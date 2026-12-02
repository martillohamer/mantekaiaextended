import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Key, Plus, Copy, Check, Eye, EyeOff, Trash2 } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'

interface ClientKey {
  id: number
  name: string
  key_prefix: string
  enabled: number
  created_at: string
  last_used_at: string | null
}

interface CreatedClientKey extends ClientKey {
  key: string
}

function formatDate(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z')
  return d.toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' })
}

export default function ApiKeysPage() {
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [createdKey, setCreatedKey] = useState<CreatedClientKey | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [renamingId, setRenamingId] = useState<number | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [revealed, setRevealed] = useState<Record<number, string>>({})
  const [revealError, setRevealError] = useState<Record<number, string>>({})

  const { data, isLoading } = useQuery<ClientKey[]>({
    queryKey: ['client-keys'],
    queryFn: () => apiFetch('/api/client-keys'),
  })

  const createKey = useMutation({
    mutationFn: (n: string) =>
      apiFetch<CreatedClientKey>('/api/client-keys', {
        method: 'POST',
        body: JSON.stringify({ name: n }),
      }),
    onSuccess: (row) => {
      setCreatedKey(row)
      setName('')
      queryClient.invalidateQueries({ queryKey: ['client-keys'] })
    },
  })

  const patchKey = useMutation({
    mutationFn: (vars: { id: number; patch: { name?: string; enabled?: boolean } }) =>
      apiFetch(`/api/client-keys/${vars.id}`, {
        method: 'PATCH',
        body: JSON.stringify(vars.patch),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['client-keys'] }),
  })

  const deleteKey = useMutation({
    mutationFn: (id: number) =>
      fetch(`${import.meta.env.BASE_URL.replace(/\/$/, '')}/api/client-keys/${id}`, {
        method: 'DELETE',
      }).then((r) => {
        if (!r.ok && r.status !== 204) throw new Error(`HTTP ${r.status}`)
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['client-keys'] }),
  })

  function copyToClipboard(value: string, tag: string) {
    navigator.clipboard.writeText(value)
    setCopiedId(tag)
    setTimeout(() => setCopiedId(null), 2000)
  }

  async function toggleReveal(id: number) {
    if (revealed[id]) {
      setRevealed((s) => {
        const { [id]: _, ...rest } = s
        return rest
      })
      return
    }
    setRevealError((s) => {
      const { [id]: _, ...rest } = s
      return rest
    })
    try {
      const res = await apiFetch<{ id: number; key: string }>(`/api/client-keys/${id}/reveal`)
      setRevealed((s) => ({ ...s, [id]: res.key }))
      setTimeout(() => {
        setRevealed((s) => {
          if (s[id] !== res.key) return s
          const { [id]: _, ...rest } = s
          return rest
        })
      }, 60000)
    } catch (err) {
      setRevealError((s) => ({ ...s, [id]: (err as Error).message }))
    }
  }

  const activeCount = (data ?? []).filter(k => k.enabled === 1).length

  return (
    <div className="space-y-6">
      <div className="rounded-xl border bg-card/80 backdrop-blur-sm p-4 sm:p-5 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">API Keys</h1>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-700/40 bg-teal-950/50 px-2.5 py-0.5 text-xs font-medium text-teal-300">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-teal-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-teal-400" />
                </span>
                {activeCount} activas
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border bg-background/70 px-2.5 py-0.5 text-xs text-muted-foreground tabular-nums">
                <Key className="size-3 text-teal-400" />
                {data?.length ?? 0} registradas
              </span>
            </div>
            <p className="text-sm text-muted-foreground">
              Create one named key per project — the analytics page shows how much each project is burning.
            </p>
          </div>
        </div>
      </div>

      {/* Create new key */}
      <div className="rounded-xl border bg-card/90 p-5 shadow-sm">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!name.trim() || createKey.isPending) return
            createKey.mutate(name.trim())
          }}
          className="flex items-end gap-3 flex-wrap"
        >
          <div className="flex-1 min-w-[240px]">
            <Label htmlFor="new-key-name" className="text-xs uppercase tracking-wider text-muted-foreground">
              New Key Name
            </Label>
            <Input
              id="new-key-name"
              placeholder="e.g. Cline, EmlakCopilot, MCP"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1.5 bg-background/80"
              maxLength={80}
            />
          </div>
          <Button
            type="submit"
            disabled={!name.trim() || createKey.isPending}
            className="bg-teal-700 hover:bg-teal-600 text-white gap-1.5"
          >
            <Plus className="size-4" />
            {createKey.isPending ? 'Creating…' : 'Create'}
          </Button>
        </form>
        {createKey.isError && (
          <p className="text-sm text-rose-400 mt-3">
            {(createKey.error as Error).message}
          </p>
        )}
      </div>

      {/* Plain key reveal — shown ONCE after creation */}
      {createdKey && (
        <div className="rounded-xl border border-emerald-600/40 bg-emerald-950/30 p-5 shadow-sm">
          <div className="flex items-start justify-between gap-3 mb-3">
            <div>
              <h3 className="text-sm font-semibold text-emerald-300">Key "{createdKey.name}" created</h3>
              <p className="text-xs text-muted-foreground mt-1">
                Copy this key now — it will not be shown again.
              </p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setCreatedKey(null)}
              aria-label="Close"
            >
              ✕
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 font-mono text-xs bg-background/90 border rounded-lg px-3 py-2 break-all">
              {createdKey.key}
            </code>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => copyToClipboard(createdKey.key, 'created')}
              className="gap-1.5"
            >
              {copiedId === 'created' ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
              {copiedId === 'created' ? 'Copied' : 'Copy'}
            </Button>
          </div>
        </div>
      )}

      {/* List */}
      <div className="rounded-xl border bg-card/90 shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b bg-muted/30 flex items-center justify-between">
          <span className="text-xs uppercase tracking-wider text-muted-foreground font-medium">
            Existing Keys
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {data?.length ?? 0} keys
          </span>
        </div>
        {isLoading ? (
          <div className="p-8 text-center text-sm text-muted-foreground">Loading…</div>
        ) : !data || data.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">No keys yet.</div>
        ) : (
          <ul className="divide-y">
            {data.map((row) => {
              const isGeneral = row.id === 1
              const isEnabled = row.enabled === 1
              const isRenaming = renamingId === row.id
              return (
                <li
                  key={row.id}
                  className="px-5 py-4 hover:bg-muted/25 transition-colors"
                >
                  <div className="flex items-center gap-4 flex-wrap">
                    <div className="flex-1 min-w-[200px]">
                      {isRenaming ? (
                        <div className="flex items-center gap-2">
                          <Input
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            className="h-8 text-sm bg-background/80"
                            autoFocus
                            maxLength={80}
                          />
                          <Button
                            size="sm"
                            onClick={() => {
                              if (!renameValue.trim()) return
                              patchKey.mutate(
                                { id: row.id, patch: { name: renameValue.trim() } },
                                { onSuccess: () => setRenamingId(null) },
                              )
                            }}
                          >
                            Save
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setRenamingId(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className={`size-2 rounded-full ${isEnabled ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                          <span className="text-sm font-medium">{row.name}</span>
                          {isGeneral && (
                            <Badge variant="secondary" className="text-[10px]">
                              Default (protected)
                            </Badge>
                          )}
                          {!isEnabled && (
                            <Badge variant="outline" className="text-[10px] border-amber-500/50 text-amber-400">
                              disabled
                            </Badge>
                          )}
                        </div>
                      )}
                      <div className="flex items-center gap-2 mt-1.5">
                        <code className="text-[11px] font-mono text-muted-foreground break-all bg-background/60 px-2 py-0.5 rounded border">
                          {revealed[row.id] ?? `${row.key_prefix}••••••••••••••••`}
                        </code>
                        <button
                          type="button"
                          onClick={() => toggleReveal(row.id)}
                          className="text-muted-foreground hover:text-foreground transition-colors shrink-0"
                          aria-label={revealed[row.id] ? 'Hide key' : 'Show key'}
                          title={revealed[row.id] ? 'Hide key' : 'Show key'}
                        >
                          {revealed[row.id] ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                        </button>
                        {revealed[row.id] && (
                          <button
                            type="button"
                            onClick={() => copyToClipboard(revealed[row.id]!, `row-${row.id}`)}
                            className="inline-flex items-center gap-1 text-[11px] text-teal-300 hover:text-teal-200 transition-colors shrink-0 px-1.5"
                          >
                            {copiedId === `row-${row.id}` ? <Check className="size-3 text-emerald-400" /> : <Copy className="size-3" />}
                            {copiedId === `row-${row.id}` ? 'Copied' : 'Copy'}
                          </button>
                        )}
                      </div>
                      {revealError[row.id] && (
                        <p className="text-[11px] text-amber-400 mt-1">{revealError[row.id]}</p>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground min-w-[130px] tabular-nums">
                      <div>
                        <span className="text-muted-foreground/70">created</span>{' '}
                        <span className="text-foreground/85">{formatDate(row.created_at)}</span>
                      </div>
                      <div>
                        <span className="text-muted-foreground/70">last used</span>{' '}
                        <span className="text-foreground/85">{formatDate(row.last_used_at)}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {!isRenaming && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setRenamingId(row.id)
                            setRenameValue(row.name)
                          }}
                        >
                          Rename
                        </Button>
                      )}
                      {!isGeneral && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            patchKey.mutate({ id: row.id, patch: { enabled: !isEnabled } })
                          }
                        >
                          {isEnabled ? 'Disable' : 'Enable'}
                        </Button>
                      )}
                      {!isGeneral && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-rose-400 hover:text-rose-300 gap-1"
                          onClick={() => {
                            if (confirm(`Delete key "${row.name}"? This cannot be undone.`)) {
                              deleteKey.mutate(row.id)
                            }
                          }}
                        >
                          <Trash2 className="size-3.5" />
                          Delete
                        </Button>
                      )}
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
