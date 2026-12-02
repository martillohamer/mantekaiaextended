import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { RefreshCw, Layers, Download, XCircle, BarChart3 } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'

type RequestCounts = { total: number; completed: number; failed: number }
type Batch = {
  id: string
  object: 'batch'
  status: 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled'
  request_counts: RequestCounts
  priority: 'low' | 'normal' | 'high'
  metadata: Record<string, unknown> | null
  callback_url: string | null
  callback_status: string | null
  callback_attempts: number
  created_at: string
  started_at: string | null
  finished_at: string | null
}
type BatchList = { data: Batch[]; next_cursor: string | null }

const STATUS_BADGE: Record<Batch['status'], string> = {
  queued: 'bg-amber-950 text-amber-200 border border-amber-800/40',
  processing: 'bg-teal-950 text-teal-200 border border-teal-700/40',
  completed: 'bg-emerald-950 text-emerald-200 border border-emerald-800/40',
  failed: 'bg-rose-950 text-rose-200 border border-rose-800/40',
  cancelled: 'bg-muted text-muted-foreground border',
}

function elapsed(from: string, to: string | null): string {
  const start = new Date(from + 'Z').getTime()
  const end = to ? new Date(to + 'Z').getTime() : Date.now()
  const s = Math.max(0, Math.floor((end - start) / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

function ProgressBar({ counts }: { counts: RequestCounts }) {
  const done = counts.completed + counts.failed
  const pct = counts.total ? Math.round((done / counts.total) * 100) : 0
  return (
    <div className="w-full">
      <div className="flex justify-between text-xs text-muted-foreground mb-1 tabular-nums">
        <span>
          {counts.completed} ok · {counts.failed} fail
        </span>
        <span>{pct}%</span>
      </div>
      <div className="h-2 rounded-full bg-muted overflow-hidden">
        <div className="h-full bg-teal-500 transition-all" style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

export default function BatchesPage() {
  const qc = useQueryClient()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [statusFilter, setStatusFilter] = useState<string>('')

  const { data, isLoading, isFetching, refetch } = useQuery<BatchList>({
    queryKey: ['batches', statusFilter],
    queryFn: () =>
      apiFetch(`/api/batches${statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : ''}`),
    refetchInterval: 5000,
  })

  const cancelMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/batches/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['batches'] }),
  })

  const batches = data?.data ?? []
  const selected = batches.find((b) => b.id === selectedId) ?? null
  const activeCount = batches.filter((b) => b.status === 'processing' || b.status === 'queued').length

  return (
    <div className="space-y-6">
      <div className="rounded-xl border bg-card/80 backdrop-blur-sm p-4 sm:p-5 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">Batches</h1>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-700/40 bg-teal-950/50 px-2.5 py-0.5 text-xs font-medium text-teal-300">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-teal-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-teal-400" />
                </span>
                Polling 5s · {activeCount} activos
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border bg-background/70 px-2.5 py-0.5 text-xs text-muted-foreground tabular-nums">
                <Layers className="size-3 text-teal-400" />
                {batches.length} lotes
              </span>
            </div>
            <p className="text-sm text-muted-foreground">
              Async batch jobs with live progress, callbacks, and JSONL result exports.
            </p>
          </div>

          <div className="flex gap-2 items-center flex-wrap shrink-0">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="text-xs border rounded-lg px-3 py-1.5 bg-background/80 text-foreground"
            >
              <option value="">All status</option>
              <option value="queued">Queued</option>
              <option value="processing">Processing</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
            </select>
            <Button
              variant="outline"
              size="sm"
              onClick={() => refetch()}
              className="gap-1.5 hover:border-teal-700/60 hover:text-teal-300"
            >
              <RefreshCw className={`size-3.5 ${isFetching ? 'animate-spin' : ''}`} />
              {isFetching ? 'Refreshing…' : 'Refresh'}
            </Button>
          </div>
        </div>
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : batches.length === 0 ? (
        <div className="rounded-xl border border-dashed p-8 text-center bg-card/50">
          <p className="text-sm text-muted-foreground">No batches yet.</p>
        </div>
      ) : (
        <div className="rounded-xl border bg-card/90 shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/30 border-b">
              <tr className="text-left text-xs uppercase tracking-wider text-muted-foreground">
                <th className="px-4 py-3 font-medium">ID</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Progress</th>
                <th className="px-4 py-3 font-medium">Priority</th>
                <th className="px-4 py-3 font-medium">Source</th>
                <th className="px-4 py-3 font-medium">Created</th>
                <th className="px-4 py-3 font-medium">Elapsed</th>
                <th className="px-4 py-3 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {batches.map((b) => {
                const source =
                  (b.metadata?.source as string | undefined) ??
                  (b.metadata?.tag as string | undefined) ??
                  '—'
                const canCancel = b.status === 'queued' || b.status === 'processing'
                return (
                  <tr key={b.id} className="hover:bg-muted/25 transition-colors cursor-pointer" onClick={() => setSelectedId(b.id)}>
                    <td className="px-4 py-3 font-mono text-xs">{b.id.slice(0, 16)}…</td>
                    <td className="px-4 py-3">
                      <span className={`inline-block text-xs px-2 py-0.5 rounded ${STATUS_BADGE[b.status]}`}>
                        {b.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 w-48"><ProgressBar counts={b.request_counts} /></td>
                    <td className="px-4 py-3 text-xs">{b.priority}</td>
                    <td className="px-4 py-3 text-xs">{source}</td>
                    <td className="px-4 py-3 text-xs tabular-nums">{new Date(b.created_at + 'Z').toLocaleString()}</td>
                    <td className="px-4 py-3 text-xs tabular-nums">{elapsed(b.created_at, b.finished_at)}</td>
                    <td className="px-4 py-3 text-xs">
                      <button
                        type="button"
                        disabled={!canCancel || cancelMutation.isPending}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-xs hover:bg-muted disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                        onClick={(e) => {
                          e.stopPropagation()
                          if (confirm(`Cancel batch ${b.id}?`)) cancelMutation.mutate(b.id)
                        }}
                      >
                        <XCircle className="size-3 text-rose-400" />
                        Cancel
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {selected && <BatchDetail batch={selected} onClose={() => setSelectedId(null)} />}
    </div>
  )
}

function BatchDetail({ batch, onClose }: { batch: Batch; onClose: () => void }) {
  const [results, setResults] = useState<string>('')
  const [loading, setLoading] = useState(false)

  async function loadResults() {
    setLoading(true)
    try {
      const base = import.meta.env.BASE_URL.replace(/\/$/, '')
      const res = await fetch(`${base}/api/batches/${batch.id}/results`)
      const text = await res.text()
      if (!res.ok) {
        let msg = `HTTP ${res.status}`
        try { msg = JSON.parse(text).error?.message ?? msg } catch { /* keep msg */ }
        setResults(`Error loading results: ${msg}`)
        return
      }
      setResults(text)
    } catch (e: any) {
      setResults(`Error loading results: ${e.message}`)
    } finally {
      setLoading(false)
    }
  }

  function downloadResults() {
    const blob = new Blob([results || ''], { type: 'application/x-ndjson' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${batch.id}.jsonl`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-4" onClick={onClose}>
      <div className="bg-card border rounded-xl shadow-xl max-w-3xl w-full max-h-[90vh] overflow-y-auto p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between border-b pb-3">
          <div>
            <h2 className="text-base font-semibold">Batch detail</h2>
            <p className="font-mono text-xs text-muted-foreground break-all mt-0.5">{batch.id}</p>
          </div>
          <button onClick={onClose} className="text-sm text-muted-foreground hover:text-foreground">✕</button>
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 mt-4 text-sm">
          <dt className="text-muted-foreground">Status</dt>
          <dd>
            <span className={`inline-block text-xs px-2 py-0.5 rounded ${STATUS_BADGE[batch.status]}`}>{batch.status}</span>
          </dd>
          <dt className="text-muted-foreground">Counts</dt>
          <dd className="tabular-nums">
            {batch.request_counts.completed}/{batch.request_counts.total} ok · {batch.request_counts.failed} fail
          </dd>
          <dt className="text-muted-foreground">Priority</dt>
          <dd>{batch.priority}</dd>
          <dt className="text-muted-foreground">Created</dt>
          <dd className="text-xs tabular-nums">{new Date(batch.created_at + 'Z').toLocaleString()}</dd>
          {batch.finished_at && (
            <>
              <dt className="text-muted-foreground">Finished</dt>
              <dd className="text-xs tabular-nums">{new Date(batch.finished_at + 'Z').toLocaleString()}</dd>
            </>
          )}
          {batch.callback_url && (
            <>
              <dt className="text-muted-foreground">Callback</dt>
              <dd className="font-mono text-xs break-all">{batch.callback_url}</dd>
              <dt className="text-muted-foreground">Callback delivery</dt>
              <dd className="text-xs">
                {batch.callback_status
                  ? `${batch.callback_status}${batch.callback_attempts ? ` (${batch.callback_attempts} attempt${batch.callback_attempts > 1 ? 's' : ''})` : ''}`
                  : 'pending'}
              </dd>
            </>
          )}
          {batch.metadata && (
            <>
              <dt className="text-muted-foreground">Metadata</dt>
              <dd className="font-mono text-xs">{JSON.stringify(batch.metadata)}</dd>
            </>
          )}
        </dl>

        <div className="mt-5 flex gap-2 flex-wrap">
          <Button variant="outline" size="sm" onClick={loadResults} className="gap-1.5">
            <BarChart3 className="size-3.5" />
            {loading ? 'Loading…' : 'Load results'}
          </Button>
          {results && (
            <Button variant="outline" size="sm" onClick={downloadResults} className="gap-1.5">
              <Download className="size-3.5" />
              Download JSONL
            </Button>
          )}
        </div>
        {results && (
          <pre className="mt-3 p-3 bg-background/80 border rounded-lg text-xs overflow-x-auto max-h-80 font-mono">
            {results.split('\n').slice(0, 100).join('\n')}
            {results.split('\n').length > 100 ? '\n…(truncated)' : ''}
          </pre>
        )}
      </div>
    </div>
  )
}
