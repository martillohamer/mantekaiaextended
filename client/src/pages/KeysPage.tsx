import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { KeyRound, RefreshCw, ShieldCheck, Copy, Check, Plus, Trash2, Search } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { ApiKey, Platform } from '../../../shared/types'

const PLATFORMS: { value: Platform; label: string }[] = [
  { value: 'google', label: 'Google AI Studio' },
  { value: 'groq', label: 'Groq' },
  { value: 'cerebras', label: 'Cerebras' },
  { value: 'sambanova', label: 'SambaNova' },
  { value: 'nvidia', label: 'NVIDIA NIM' },
  { value: 'mistral', label: 'Mistral' },
  { value: 'openrouter', label: 'OpenRouter' },
  { value: 'github', label: 'GitHub Models' },
  { value: 'cohere', label: 'Cohere' },
  { value: 'cloudflare', label: 'Cloudflare Workers AI' },
  { value: 'zhipu', label: 'Zhipu AI (Z.ai)' },
  { value: 'ollama', label: 'Ollama Cloud' },
]

const statusDot: Record<string, string> = {
  healthy: 'bg-emerald-400',
  rate_limited: 'bg-amber-400',
  invalid: 'bg-rose-400',
  error: 'bg-rose-400',
  unknown: 'bg-muted-foreground/40',
}

const statusLabel: Record<string, string> = {
  healthy: 'healthy',
  rate_limited: 'rate-limited',
  invalid: 'invalid',
  error: 'error',
  unknown: 'unchecked',
}

interface HealthPlatform {
  platform: string
  totalKeys: number
  healthyKeys: number
  rateLimitedKeys: number
  invalidKeys: number
  errorKeys: number
  unknownKeys: number
}

interface HealthData {
  platforms: HealthPlatform[]
  keys: { id: number; platform: string; status: string; lastCheckedAt: string | null }[]
}

function UnifiedKeySection() {
  const queryClient = useQueryClient()
  const [showKey, setShowKey] = useState(false)
  const [copied, setCopied] = useState(false)

  const { data } = useQuery<{ apiKey: string }>({
    queryKey: ['unified-key'],
    queryFn: () => apiFetch('/api/settings/api-key'),
  })

  const regenerate = useMutation({
    mutationFn: () => apiFetch('/api/settings/api-key/regenerate', { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['unified-key'] }),
  })

  const apiKey = data?.apiKey ?? ''
  const masked = apiKey ? apiKey.slice(0, 13) + '•'.repeat(32) : '…'
  const baseUrl = import.meta.env.DEV
    ? `http://${window.location.hostname}:${__SERVER_PORT__}/v1`
    : `${window.location.origin}/v1`

  function copy() {
    if (!apiKey) return
    navigator.clipboard.writeText(apiKey)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <section className="rounded-xl border bg-card/90 p-5 shadow-sm">
      <div className="flex items-start justify-between gap-4 mb-3.5 flex-wrap">
        <div>
          <div className="flex items-center gap-2">
            <KeyRound className="size-4 text-teal-400" />
            <h2 className="text-sm font-semibold">Your unified API key</h2>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Use this as your OpenAI <code className="font-mono text-teal-300">api_key</code>; it authenticates requests to this proxy.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => regenerate.mutate()}
          disabled={regenerate.isPending}
          className="gap-1.5"
        >
          <RefreshCw className={`size-3.5 ${regenerate.isPending ? 'animate-spin' : ''}`} />
          Regenerate
        </Button>
      </div>

      <div className="flex items-center gap-2">
        <code className="flex-1 font-mono text-xs bg-background/80 border px-3 py-2 rounded-lg select-all truncate tabular-nums">
          {showKey ? apiKey : masked}
        </code>
        <Button variant="outline" size="sm" onClick={() => setShowKey(!showKey)}>
          {showKey ? 'Hide' : 'Show'}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={copy}
          className="gap-1.5 hover:border-teal-700/60 hover:text-teal-300"
        >
          {copied ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>

      <div className="mt-4 pt-3 border-t border-border/60 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground">Base URL:</span>
          <code className="font-mono text-foreground bg-background/70 px-2 py-0.5 rounded border">{baseUrl}</code>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground">Endpoint:</span>
          <code className="font-mono text-teal-300 bg-background/70 px-2 py-0.5 rounded border">/v1/chat/completions</code>
        </div>
      </div>
    </section>
  )
}

export default function KeysPage() {
  const queryClient = useQueryClient()
  const [platform, setPlatform] = useState<Platform | ''>('')
  const [apiKey, setApiKey] = useState('')
  const [accountId, setAccountId] = useState('')
  const [label, setLabel] = useState('')
  const [filterText, setFilterText] = useState('')
  const [statusFilter, setStatusFilter] = useState<string>('all')

  const { data: keys = [], isLoading } = useQuery<ApiKey[]>({
    queryKey: ['keys'],
    queryFn: () => apiFetch('/api/keys'),
  })

  const { data: healthData } = useQuery<HealthData>({
    queryKey: ['health'],
    queryFn: () => apiFetch('/api/health'),
    refetchInterval: 30000,
  })

  const addKey = useMutation({
    mutationFn: (body: { platform: string; key: string; label?: string }) =>
      apiFetch('/api/keys', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['keys'] })
      queryClient.invalidateQueries({ queryKey: ['health'] })
      queryClient.invalidateQueries({ queryKey: ['fallback'] })
      setPlatform('')
      setApiKey('')
      setAccountId('')
      setLabel('')
    },
  })

  const deleteKey = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/keys/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['keys'] })
      queryClient.invalidateQueries({ queryKey: ['health'] })
    },
  })

  const checkAll = useMutation({
    mutationFn: () => apiFetch('/api/health/check-all', { method: 'POST' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['health'] })
      queryClient.invalidateQueries({ queryKey: ['keys'] })
    },
  })

  const checkKey = useMutation({
    mutationFn: (keyId: number) => apiFetch(`/api/health/check/${keyId}`, { method: 'POST' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['health'] })
      queryClient.invalidateQueries({ queryKey: ['keys'] })
    },
  })

  const needsAccountId = platform === 'cloudflare'

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!platform || !apiKey) return
    if (needsAccountId && !accountId) return
    const key = needsAccountId ? `${accountId}:${apiKey}` : apiKey
    addKey.mutate({ platform, key, label: label || undefined })
  }

  const healthKeyMap = new Map<number, { status: string; lastCheckedAt: string | null }>()
  for (const k of healthData?.keys ?? []) healthKeyMap.set(k.id, k)

  const healthyCount = keys.filter(k => (healthKeyMap.get(k.id)?.status ?? k.status) === 'healthy').length

  const filteredKeys = keys.filter(k => {
    const st = healthKeyMap.get(k.id)?.status ?? k.status
    if (statusFilter !== 'all' && st !== statusFilter) return false
    if (!filterText.trim()) return true
    const q = filterText.toLowerCase()
    return (
      k.platform.toLowerCase().includes(q) ||
      (k.label ?? '').toLowerCase().includes(q) ||
      k.maskedKey.toLowerCase().includes(q)
    )
  })

  const grouped = PLATFORMS.map(p => ({
    ...p,
    keys: filteredKeys.filter(k => k.platform === p.value),
  })).filter(p => p.keys.length > 0)

  return (
    <div className="space-y-6">
      <div className="rounded-xl border bg-card/80 backdrop-blur-sm p-4 sm:p-5 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">Keys</h1>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-700/40 bg-teal-950/50 px-2.5 py-0.5 text-xs font-medium text-teal-300">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-teal-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-teal-400" />
                </span>
                {healthyCount}/{keys.length} sanas
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border bg-background/70 px-2.5 py-0.5 text-xs text-muted-foreground tabular-nums">
                <ShieldCheck className="size-3 text-emerald-400" />
                {grouped.length} proveedores activos
              </span>
            </div>
            <p className="text-sm text-muted-foreground">
              Provider credentials and the unified API key your apps connect with.
            </p>
          </div>

          {keys.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => checkAll.mutate()}
              disabled={checkAll.isPending}
              className="gap-1.5 shrink-0 hover:border-teal-700/60 hover:text-teal-300"
            >
              <RefreshCw className={`size-3.5 ${checkAll.isPending ? 'animate-spin' : ''}`} />
              {checkAll.isPending ? 'Checking…' : 'Check all'}
            </Button>
          )}
        </div>
      </div>

      <UnifiedKeySection />

      <section className="rounded-xl border bg-card/90 p-5 shadow-sm">
        <h2 className="text-sm font-semibold mb-3.5 flex items-center gap-2">
          <Plus className="size-4 text-teal-400" />
          Add a provider key
        </h2>
        <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5">
            <Label className="text-xs">Platform</Label>
            <Select value={platform} onValueChange={(v) => setPlatform(v as Platform)}>
              <SelectTrigger className="w-[220px] bg-background/80">
                <SelectValue placeholder="Select provider" />
              </SelectTrigger>
              <SelectContent>
                {PLATFORMS.map(p => (
                  <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {needsAccountId && (
            <div className="space-y-1.5">
              <Label className="text-xs">Account ID</Label>
              <Input
                value={accountId}
                onChange={e => setAccountId(e.target.value)}
                placeholder="a1b2c3d4…"
                className="w-[200px] font-mono text-xs bg-background/80"
              />
            </div>
          )}
          <div className="space-y-1.5 flex-1 min-w-[240px]">
            <Label className="text-xs">{needsAccountId ? 'API token' : 'API key'}</Label>
            <Input
              type="password"
              value={apiKey}
              onChange={e => setApiKey(e.target.value)}
              placeholder={needsAccountId ? 'Bearer token' : 'paste key here'}
              className="font-mono text-xs bg-background/80"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Label</Label>
            <Input
              value={label}
              onChange={e => setLabel(e.target.value)}
              placeholder="optional"
              className="w-[160px] bg-background/80"
            />
          </div>
          <Button
            type="submit"
            size="sm"
            disabled={!platform || !apiKey || (needsAccountId && !accountId) || addKey.isPending}
            className="bg-teal-700 hover:bg-teal-600 text-white"
          >
            {addKey.isPending ? 'Adding…' : 'Add key'}
          </Button>
        </form>
        {addKey.isError && (
          <p className="text-rose-400 text-xs mt-2">{(addKey.error as Error).message}</p>
        )}
      </section>

      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">Configured providers</h2>
          {keys.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap">
              <div className="relative">
                <Search className="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                <Input
                  value={filterText}
                  onChange={e => setFilterText(e.target.value)}
                  placeholder="Filtrar proveedor o etiqueta…"
                  className="h-8 pl-8 w-[220px] text-xs bg-card"
                />
              </div>
              <div className="inline-flex rounded-lg border bg-card p-0.5 text-xs">
                {(['all', 'healthy', 'rate_limited', 'invalid'] as const).map(st => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-2.5 py-1 rounded-md capitalize transition-colors ${
                      statusFilter === st
                        ? 'bg-teal-700 text-white'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {st === 'all' ? 'Todas' : statusLabel[st] ?? st}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : grouped.length === 0 ? (
          <div className="rounded-xl border border-dashed p-8 text-center bg-card/50">
            <p className="text-sm text-muted-foreground">
              {keys.length === 0
                ? 'No provider keys yet. Add one above to start routing.'
                : 'Ninguna clave coincide con el filtro actual.'}
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            {grouped.map(group => (
              <div key={group.value}>
                <div className="flex items-baseline justify-between mb-2">
                  <h3 className="text-sm font-medium text-foreground">{group.label}</h3>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {group.keys.length} key{group.keys.length === 1 ? '' : 's'}
                  </span>
                </div>
                <div className="rounded-xl border divide-y bg-card/90 overflow-hidden shadow-sm">
                  {group.keys.map(k => {
                    const h = healthKeyMap.get(k.id)
                    const status = h?.status ?? k.status
                    const lastChecked = h?.lastCheckedAt
                    return (
                      <div key={k.id} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/30 transition-colors flex-wrap">
                        <span className={`size-2 rounded-full flex-shrink-0 ${statusDot[status] ?? statusDot.unknown}`} />
                        <code className="text-xs font-mono flex-shrink-0">{k.maskedKey}</code>
                        {k.label && (
                          <span className="text-xs px-2 py-0.5 rounded bg-muted text-muted-foreground">
                            {k.label}
                          </span>
                        )}
                        <span className="text-xs text-muted-foreground">{statusLabel[status] ?? status}</span>
                        <div className="flex-1" />
                        {k.daysUntilExpiry != null && (
                          <span
                            className={`text-[11px] tabular-nums rounded px-1.5 py-0.5 ${
                              k.daysUntilExpiry < 7   ? 'bg-rose-950 text-rose-300 border border-rose-800/50' :
                              k.daysUntilExpiry < 30  ? 'bg-amber-950 text-amber-300 border border-amber-800/50' :
                              'bg-muted text-muted-foreground'
                            }`}
                            title={k.expiresAt ? `Expires ${new Date(k.expiresAt + 'Z').toLocaleString()}` : 'No expiry'}
                          >
                            {k.daysUntilExpiry < 0 ? 'expired' : `${k.daysUntilExpiry}d left`}
                          </span>
                        )}
                        {lastChecked && (
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            {new Date(lastChecked).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        )}
                        <Button variant="ghost" size="xs" onClick={() => checkKey.mutate(k.id)} disabled={checkKey.isPending}>
                          Check
                        </Button>
                        <Button
                          variant="ghost"
                          size="xs"
                          className="text-muted-foreground hover:text-rose-400 gap-1"
                          onClick={() => deleteKey.mutate(k.id)}
                          disabled={deleteKey.isPending}
                        >
                          <Trash2 className="size-3" />
                          Remove
                        </Button>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
