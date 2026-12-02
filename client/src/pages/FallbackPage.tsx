import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Layers, Sparkles, Gauge, DollarSign, Award, Search, Save, RotateCcw } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'

interface FallbackEntry {
  modelDbId: number
  priority: number
  effectivePriority: number
  penalty: number
  rateLimitHits: number
  enabled: boolean
  platform: string
  modelId: string
  displayName: string
  intelligenceRank: number
  speedRank: number
  sizeLabel: string
  rpmLimit: number | null
  rpdLimit: number | null
  monthlyTokenBudget: string
  keyCount: number
}

function formatTokens(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return String(n)
}

interface TokenUsageModelRow {
  displayName: string
  platform: string
  modelId?: string
  modality?: 'text' | 'image_gen' | 'embedding' | 'audio_tts' | 'audio_stt' | 'rerank'
  budget: number
  dailyBudget?: number
  monthlyUsed?: number
  dailyUsed?: number
  keyCount?: number
  neuronsPerCall?: number
  unlimited?: boolean
}

interface ModalityBlock {
  totalBudget: number
  totalDailyBudget: number
  totalMonthlyUsed: number
  totalDailyUsed: number
  models: TokenUsageModelRow[]
}

interface TokenUsageData {
  totalBudget: number
  totalUsed: number
  totalDailyBudget?: number
  totalDailyUsed?: number
  models: TokenUsageModelRow[]
  text?: ModalityBlock
  images?: ModalityBlock
  embeddings?: ModalityBlock
  audio_tts?: ModalityBlock
  audio_stt?: ModalityBlock
  rerank?: ModalityBlock
}

interface BudgetView {
  title: string
  unit: 'tokens' | 'images' | 'calls'
  totalBudget: number
  totalUsed: number
  models: { displayName: string; platform: string; budget: number; used: number; unlimited?: boolean }[]
}

const platformColors: Record<string, string> = {
  google:      '#4285f4',
  groq:        '#f55036',
  cerebras:    '#8b5cf6',
  sambanova:   '#14b8a6',
  nvidia:      '#76b900',
  mistral:     '#f59e0b',
  openrouter:  '#ec4899',
  github:      '#6e7b8b',
  cohere:      '#d946ef',
  cloudflare:  '#f38020',
  zhipu:       '#06b6d4',
  ollama:      '#000000',
  pollinations:'#a855f7',
}

function formatUnit(n: number, unit: 'tokens' | 'images' | 'calls'): string {
  if (unit === 'images' || unit === 'calls') return Math.round(n).toLocaleString()
  return formatTokens(n)
}

function TokenUsageBar({ data }: { data: BudgetView }) {
  const { title, totalBudget, totalUsed, models, unit } = data
  const remaining = Math.max(0, totalBudget - totalUsed)
  const remainingPct = totalBudget > 0 ? Math.round((remaining / totalBudget) * 100) : 0

  const modelsWithWidth = models.map(m => {
    const perModelRemaining = Math.max(0, m.budget - (m.used ?? 0))
    return {
      ...m,
      remainingTokens: perModelRemaining,
      widthPct: m.unlimited ? 0 : (totalBudget > 0 ? (perModelRemaining / totalBudget) * 100 : 0),
    }
  })
  const usedPct = totalBudget > 0 ? (totalUsed / totalBudget) * 100 : 0

  return (
    <section className="rounded-xl border bg-card/90 p-5 shadow-sm">
      <div className="flex items-baseline justify-between gap-3 mb-3 flex-wrap">
        <h2 className="text-sm font-semibold">{title}</h2>
        <span className="text-xs text-muted-foreground tabular-nums">
          Used <span className="text-foreground font-medium">{formatUnit(totalUsed, unit)}</span>
          <span className="mx-1.5">·</span>
          Remaining <span className="text-teal-300 font-medium">{formatUnit(remaining, unit)}</span>
          <span className="mx-1.5">·</span>
          Total {formatUnit(totalBudget, unit)}
          <span className="mx-1.5">·</span>
          {remainingPct}% left
        </span>
      </div>

      <div className="flex h-2.5 rounded-full overflow-hidden bg-muted">
        {modelsWithWidth.map((m, i) => (
          <div
            key={i}
            title={`${m.displayName} (${m.platform}) — ${formatUnit(m.remainingTokens, unit)} remaining`}
            style={{
              width: `${m.widthPct}%`,
              backgroundColor: platformColors[m.platform] ?? '#94a3b8',
            }}
          />
        ))}
        {totalUsed > 0 && (
          <div
            title={`Used — ${formatUnit(totalUsed, unit)}`}
            className="bg-muted-foreground/30"
            style={{ width: `${usedPct}%` }}
          />
        )}
      </div>

      <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-5 gap-y-1.5 text-xs tabular-nums">
        {modelsWithWidth.map((m, i) => (
          <div
            key={i}
            className="flex items-center gap-2 min-w-0"
            title={m.unlimited
              ? `${m.displayName} (${m.platform}) — no token quota (RPM-capped), used ${formatUnit(m.used ?? 0, unit)}`
              : `${m.displayName} (${m.platform}) — used ${formatUnit(m.used ?? 0, unit)} of ${formatUnit(m.budget, unit)}`}
          >
            <span
              className="size-2 rounded-sm flex-shrink-0"
              style={{ backgroundColor: platformColors[m.platform] ?? '#94a3b8' }}
            />
            <span className="truncate">{m.displayName}</span>
            <span className="flex-1" />
            <span className="font-mono text-muted-foreground/70 text-[10px] mr-1">
              (used {formatUnit(m.used ?? 0, unit)})
            </span>
            <span className="font-mono text-foreground">
              {m.unlimited ? '∞' : formatUnit(m.remainingTokens, unit)}
            </span>
          </div>
        ))}
      </div>
    </section>
  )
}

function SortableModelRow({
  entry,
  index,
  onToggle,
}: {
  entry: FallbackEntry
  index: number
  onToggle: (modelDbId: number, enabled: boolean) => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: entry.modelDbId,
  })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`group flex items-center gap-3 px-4 py-3 bg-card/90 hover:bg-muted/25 transition-colors ${isDragging ? 'opacity-50 ring-1 ring-teal-500/40' : ''} ${entry.enabled ? '' : 'opacity-50'}`}
    >
      <button
        {...attributes}
        {...listeners}
        className="cursor-grab active:cursor-grabbing text-muted-foreground/50 hover:text-teal-300 transition-colors"
        aria-label="Drag to reorder"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="9" cy="6" r="1.5" /><circle cx="15" cy="6" r="1.5" />
          <circle cx="9" cy="12" r="1.5" /><circle cx="15" cy="12" r="1.5" />
          <circle cx="9" cy="18" r="1.5" /><circle cx="15" cy="18" r="1.5" />
        </svg>
      </button>
      <span className="inline-flex items-center justify-center size-6 rounded-md bg-muted/70 text-xs font-mono text-teal-300 tabular-nums">
        {index + 1}
      </span>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-medium text-sm">{entry.displayName}</span>
          <span className="text-xs px-2 py-0.5 rounded bg-muted text-muted-foreground">{entry.platform}</span>
          {entry.penalty > 0 && (
            <span className="text-xs text-amber-400">
              −{entry.penalty} penalty
            </span>
          )}
        </div>
        <div className="flex gap-3 mt-1 text-xs text-muted-foreground tabular-nums flex-wrap">
          <span>Intel #{entry.intelligenceRank}</span>
          <span>Speed #{entry.speedRank}</span>
          {entry.rpmLimit && <span>{entry.rpmLimit} rpm</span>}
          {entry.rpdLimit && <span>{entry.rpdLimit} rpd</span>}
          <span>
            {/\d/.test(entry.monthlyTokenBudget)
              ? `${entry.monthlyTokenBudget} tok/mo`
              : '∞ tok/mo (RPM-capped)'}
          </span>
        </div>
      </div>
      <Switch
        checked={entry.enabled}
        onCheckedChange={(checked) => onToggle(entry.modelDbId, checked)}
      />
    </div>
  )
}

export default function FallbackPage() {
  const queryClient = useQueryClient()
  const [localEntries, setLocalEntries] = useState<FallbackEntry[] | null>(null)
  const [query, setQuery] = useState('')

  const { data: entries = [], isLoading } = useQuery<FallbackEntry[]>({
    queryKey: ['fallback'],
    queryFn: () => apiFetch('/api/fallback'),
  })

  const { data: tokenUsage } = useQuery<TokenUsageData>({
    queryKey: ['fallback', 'token-usage'],
    queryFn: () => apiFetch('/api/fallback/token-usage'),
  })

  const saveMutation = useMutation({
    mutationFn: (data: { modelDbId: number; priority: number; enabled: boolean }[]) =>
      apiFetch('/api/fallback', { method: 'PUT', body: JSON.stringify(data) }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fallback'] })
      setLocalEntries(null)
    },
  })

  const sortMutation = useMutation({
    mutationFn: (preset: string) =>
      apiFetch(`/api/fallback/sort/${preset}`, { method: 'POST' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fallback'] })
      setLocalEntries(null)
    },
  })

  const allEntries = localEntries ?? entries
  const displayEntries = allEntries.filter(e => e.keyCount > 0)
  const filteredEntries = query.trim()
    ? displayEntries.filter(e =>
        e.displayName.toLowerCase().includes(query.toLowerCase()) ||
        e.platform.toLowerCase().includes(query.toLowerCase()) ||
        e.modelId.toLowerCase().includes(query.toLowerCase())
      )
    : displayEntries
  const enabledCount = displayEntries.filter(e => e.enabled).length
  const unconfiguredPlatforms = [...new Set(allEntries.filter(e => e.keyCount === 0).map(e => e.platform))]

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const oldIndex = displayEntries.findIndex(e => e.modelDbId === active.id)
    const newIndex = displayEntries.findIndex(e => e.modelDbId === over.id)
    const reorderedVisible = arrayMove(displayEntries, oldIndex, newIndex)
    const unconfigured = allEntries.filter(e => e.keyCount === 0)
    const merged = [
      ...reorderedVisible.map((e, i) => ({ ...e, priority: i + 1 })),
      ...unconfigured.map((e, i) => ({ ...e, priority: reorderedVisible.length + i + 1 })),
    ]
    setLocalEntries(merged)
  }

  function handleToggle(modelDbId: number, enabled: boolean) {
    const updated = allEntries.map(e =>
      e.modelDbId === modelDbId ? { ...e, enabled } : e
    )
    setLocalEntries(updated)
  }

  function handleSave() {
    if (!localEntries) return
    saveMutation.mutate(
      allEntries.map(e => ({
        modelDbId: e.modelDbId,
        priority: e.priority,
        enabled: e.enabled,
      }))
    )
  }

  const hasChanges = localEntries !== null

  return (
    <div className="space-y-6">
      <div className="rounded-xl border bg-card/80 backdrop-blur-sm p-4 sm:p-5 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">Fallback chain</h1>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-700/40 bg-teal-950/50 px-2.5 py-0.5 text-xs font-medium text-teal-300">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-teal-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-teal-400" />
                </span>
                {enabledCount}/{displayEntries.length} activos
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border bg-background/70 px-2.5 py-0.5 text-xs text-muted-foreground tabular-nums">
                <Layers className="size-3 text-teal-400" />
                Orden por prioridad
              </span>
            </div>
            <p className="text-sm text-muted-foreground">
              Drag to reorder. Requests try models top-to-bottom until one succeeds.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <Button
              size="sm"
              onClick={() => sortMutation.mutate('quality')}
              disabled={sortMutation.isPending}
              className="bg-teal-700 hover:bg-teal-600 text-white gap-1.5"
            >
              <Sparkles className="size-3.5" />
              Quality
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => sortMutation.mutate('intelligence')}
              disabled={sortMutation.isPending}
              className="gap-1.5"
            >
              <Award className="size-3.5" />
              Intelligence
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => sortMutation.mutate('speed')}
              disabled={sortMutation.isPending}
              className="gap-1.5"
            >
              <Gauge className="size-3.5" />
              Speed
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => sortMutation.mutate('budget')}
              disabled={sortMutation.isPending}
              className="gap-1.5"
            >
              <DollarSign className="size-3.5" />
              Budget
            </Button>
          </div>
        </div>
      </div>

      <div className="space-y-6">
        {tokenUsage && tokenUsage.totalBudget > 0 && (
          <TokenUsageBar
            data={{
              title: 'Monthly token budget (text)',
              unit: 'tokens',
              totalBudget: tokenUsage.totalBudget,
              totalUsed: tokenUsage.totalUsed,
              models: tokenUsage.models.map((m) => ({
                displayName: m.displayName,
                platform: m.platform,
                budget: m.budget,
                used: m.monthlyUsed ?? 0,
                unlimited: m.unlimited,
              })),
            }}
          />
        )}

        {tokenUsage && (tokenUsage.totalDailyBudget ?? 0) > 0 && (
          <TokenUsageBar
            data={{
              title: 'Daily token budget (text)',
              unit: 'tokens',
              totalBudget: tokenUsage.totalDailyBudget ?? 0,
              totalUsed: tokenUsage.totalDailyUsed ?? 0,
              models: tokenUsage.models.map((m) => ({
                displayName: m.displayName,
                platform: m.platform,
                budget: m.dailyBudget ?? 0,
                used: m.dailyUsed ?? 0,
                unlimited: m.unlimited,
              })),
            }}
          />
        )}

        {tokenUsage?.images && tokenUsage.images.totalDailyBudget > 0 && (
          <TokenUsageBar
            data={{
              title: 'Daily image capacity',
              unit: 'images',
              totalBudget: tokenUsage.images.totalDailyBudget,
              totalUsed: tokenUsage.images.totalDailyUsed,
              models: tokenUsage.images.models.map((m) => ({
                displayName: m.displayName,
                platform: m.platform,
                budget: m.dailyBudget ?? 0,
                used: m.dailyUsed ?? 0,
              })),
            }}
          />
        )}
        {tokenUsage?.images && tokenUsage.images.totalBudget > 0 && (
          <TokenUsageBar
            data={{
              title: 'Monthly image capacity',
              unit: 'images',
              totalBudget: tokenUsage.images.totalBudget,
              totalUsed: tokenUsage.images.totalMonthlyUsed,
              models: tokenUsage.images.models.map((m) => ({
                displayName: m.displayName,
                platform: m.platform,
                budget: m.budget,
                used: m.monthlyUsed ?? 0,
              })),
            }}
          />
        )}

        {tokenUsage?.embeddings && tokenUsage.embeddings.totalDailyBudget > 0 && (
          <TokenUsageBar
            data={{
              title: 'Daily embedding capacity',
              unit: 'calls',
              totalBudget: tokenUsage.embeddings.totalDailyBudget,
              totalUsed: tokenUsage.embeddings.totalDailyUsed,
              models: tokenUsage.embeddings.models.map((m) => ({
                displayName: m.displayName,
                platform: m.platform,
                budget: m.dailyBudget ?? 0,
                used: m.dailyUsed ?? 0,
              })),
            }}
          />
        )}
        {tokenUsage?.embeddings && tokenUsage.embeddings.totalBudget > 0 && (
          <TokenUsageBar
            data={{
              title: 'Monthly embedding capacity',
              unit: 'calls',
              totalBudget: tokenUsage.embeddings.totalBudget,
              totalUsed: tokenUsage.embeddings.totalMonthlyUsed,
              models: tokenUsage.embeddings.models.map((m) => ({
                displayName: m.displayName,
                platform: m.platform,
                budget: m.budget,
                used: m.monthlyUsed ?? 0,
              })),
            }}
          />
        )}

        {tokenUsage?.audio_tts && tokenUsage.audio_tts.totalDailyBudget > 0 && (
          <TokenUsageBar
            data={{
              title: 'Daily TTS capacity',
              unit: 'calls',
              totalBudget: tokenUsage.audio_tts.totalDailyBudget,
              totalUsed: tokenUsage.audio_tts.totalDailyUsed,
              models: tokenUsage.audio_tts.models.map((m) => ({
                displayName: m.displayName,
                platform: m.platform,
                budget: m.dailyBudget ?? 0,
                used: m.dailyUsed ?? 0,
              })),
            }}
          />
        )}

        {tokenUsage?.audio_stt && tokenUsage.audio_stt.totalDailyBudget > 0 && (
          <TokenUsageBar
            data={{
              title: 'Daily STT capacity',
              unit: 'calls',
              totalBudget: tokenUsage.audio_stt.totalDailyBudget,
              totalUsed: tokenUsage.audio_stt.totalDailyUsed,
              models: tokenUsage.audio_stt.models.map((m) => ({
                displayName: m.displayName,
                platform: m.platform,
                budget: m.dailyBudget ?? 0,
                used: m.dailyUsed ?? 0,
              })),
            }}
          />
        )}

        {tokenUsage?.rerank && tokenUsage.rerank.totalBudget > 0 && (
          <TokenUsageBar
            data={{
              title: 'Monthly rerank capacity',
              unit: 'calls',
              totalBudget: tokenUsage.rerank.totalBudget,
              totalUsed: tokenUsage.rerank.totalMonthlyUsed,
              models: tokenUsage.rerank.models.map((m) => ({
                displayName: m.displayName,
                platform: m.platform,
                budget: m.budget,
                used: m.monthlyUsed ?? 0,
              })),
            }}
          />
        )}
        {tokenUsage?.rerank && tokenUsage.rerank.totalDailyBudget > 0 && (
          <TokenUsageBar
            data={{
              title: 'Daily rerank capacity',
              unit: 'calls',
              totalBudget: tokenUsage.rerank.totalDailyBudget,
              totalUsed: tokenUsage.rerank.totalDailyUsed,
              models: tokenUsage.rerank.models.map((m) => ({
                displayName: m.displayName,
                platform: m.platform,
                budget: m.dailyBudget ?? 0,
                used: m.dailyUsed ?? 0,
              })),
            }}
          />
        )}

        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : displayEntries.length === 0 ? (
          <div className="rounded-xl border border-dashed p-8 text-center bg-card/50">
            <p className="text-sm text-muted-foreground">
              No models available. Add API keys on the <a href="/keys" className="underline text-teal-300">Keys page</a> first.
            </p>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="relative">
                <Search className="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                <Input
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                  placeholder="Filtrar modelo o proveedor…"
                  className="h-8 pl-8 w-[240px] text-xs bg-card"
                />
              </div>
              {query && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {filteredEntries.length} coincidencias
                </span>
              )}
            </div>

            <div className="rounded-xl border divide-y overflow-hidden shadow-sm">
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleDragEnd}
              >
                <SortableContext
                  items={displayEntries.map(e => e.modelDbId)}
                  strategy={verticalListSortingStrategy}
                >
                  {filteredEntries.map((entry) => {
                    const realIndex = displayEntries.findIndex(e => e.modelDbId === entry.modelDbId)
                    return (
                      <SortableModelRow
                        key={entry.modelDbId}
                        entry={entry}
                        index={realIndex >= 0 ? realIndex : 0}
                        onToggle={handleToggle}
                      />
                    )
                  })}
                </SortableContext>
              </DndContext>
            </div>

            {hasChanges && (
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setLocalEntries(null)} className="gap-1.5">
                  <RotateCcw className="size-3.5" />
                  Discard
                </Button>
                <Button
                  size="sm"
                  onClick={handleSave}
                  disabled={saveMutation.isPending}
                  className="bg-teal-700 hover:bg-teal-600 text-white gap-1.5"
                >
                  <Save className="size-3.5" />
                  {saveMutation.isPending ? 'Saving…' : 'Save order'}
                </Button>
              </div>
            )}

            {unconfiguredPlatforms.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Hidden (no keys): {unconfiguredPlatforms.join(', ')}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  )
}
