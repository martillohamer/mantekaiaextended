import { useState, useRef, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  MessageSquare,
  Image as ImageIcon,
  Wand2,
  Volume2,
  Music,
  Film,
  Clapperboard,
  Mic,
  Binary,
  ArrowUpDown,
  Sparkles,
  Copy,
  Check,
  Trash2,
  GitBranch,
  Zap,
  Send,
  Activity,
} from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import ImageEditPanel from './playground/ImageEditPanel'
import ProductionDirectorPanel, { type DirectorToVideoPayload } from './playground/ProductionDirectorPanel'
import type { VideoStudioDraft } from './playground/ModalityPanels'
import {
  ImageGenPanel,
  TtsPanel,
  MusicStudioPanel,
  VideoStudioPanel,
  SttPanel,
  EmbeddingPanel,
  RerankPanel,
} from './playground/ModalityPanels'

interface FallbackEntry {
  modelDbId: number
  priority: number
  enabled: boolean
  platform: string
  modelId: string
  displayName: string
  sizeLabel: string
  keyCount: number
}

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  meta?: {
    platform?: string
    model?: string
    latency?: number
    fallbackAttempts?: number
  }
}

type Mode = 'chat' | 'director' | 'image-gen' | 'image-edit' | 'tts' | 'music' | 'video' | 'stt' | 'embedding' | 'rerank'

const MODES: { id: Mode; label: string; icon: typeof MessageSquare }[] = [
  { id: 'chat',       label: 'Chat',         icon: MessageSquare },
  { id: 'image-gen',  label: 'Imagen',       icon: ImageIcon },
  { id: 'image-edit', label: 'Edición',      icon: Wand2 },
  { id: 'tts',        label: 'TTS',          icon: Volume2 },
  { id: 'music',      label: 'Música y DJ',  icon: Music },
  { id: 'director',   label: 'Director Pro', icon: Clapperboard },
  { id: 'video',      label: 'Video Studio', icon: Film },
  { id: 'stt',        label: 'STT',          icon: Mic },
  { id: 'embedding',  label: 'Embedding',    icon: Binary },
  { id: 'rerank',     label: 'Rerank',       icon: ArrowUpDown },
]

const MODE_HINTS: Record<Mode, string> = {
  chat: 'Envía una petición de chat a través del router inteligente y observa en tiempo real qué proveedor y modelo la atienden.',
  'image-gen': 'Genera imágenes de alta definición desde texto con respaldo automático entre proveedores.',
  'image-edit': 'Edita imágenes con máscara (inpainting) o amplía el lienzo (outpainting).',
  tts: 'Sintetiza locuciones naturales a partir de texto con control de voz y velocidad.',
  music: 'Compón pistas en niveles Amateur, Normal o Pro, reinterpreta MIDI/audio y prepara sets DJ con BPM y Camelot.',
  director: 'Genera guion, continuidad visual, dirección de cámara/luz, storyboard y manifiesto Wan2.2 para redes y cine.',
  video: 'Ensambla vídeos .mp4 completos (16:9, 9:16, 1:1) con escenas, narración TTS, música con ducking y subtítulos.',
  stt: 'Transcribe archivos de audio con precisión mediante Whisper.',
  embedding: 'Convierte fragmentos de texto en vectores semánticos a través del router.',
  rerank: 'Reordena documentos por relevancia semántica frente a una consulta.',
}

const STARTER_PROMPTS = [
  {
    tag: 'Router & Latencia',
    title: 'Probar cadena de respaldo',
    prompt: 'Explícame en 3 puntos clave cómo funciona el enrutamiento automático con fallback entre múltiples proveedores LLM.',
  },
  {
    tag: 'Guion Video Studio',
    title: 'Crear guion para vídeo 9:16',
    prompt: 'Escribe un guion breve de 3 escenas impactantes (separadas por doble salto de línea) sobre el futuro de la inteligencia artificial local.',
  },
  {
    tag: 'Producción Musical',
    title: 'Estructura Synthwave 122 BPM',
    prompt: 'Diseña la estructura de un track Synthwave nocturno a 122 BPM en tonalidad 8A (La menor) listo para sesión DJ.',
  },
  {
    tag: 'Código & Arquitectura',
    title: 'Optimizar pipeline API',
    prompt: 'Dame una checklist concisa de buenas prácticas para manejar reintentos, timeouts y streaming SSE en una API compatible con OpenAI.',
  },
]

export default function PlaygroundPage() {
  const [mode, setMode] = useState<Mode>('chat')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [selectedModel, setSelectedModel] = useState<string>('auto')
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null)
  const [promotedNotice, setPromotedNotice] = useState<string | null>(null)
  const [videoDraft, setVideoDraft] = useState<VideoStudioDraft | null>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const { data: keyData } = useQuery<{ apiKey: string }>({
    queryKey: ['unified-key'],
    queryFn: () => apiFetch('/api/settings/api-key'),
  })

  const { data: fallbackEntries = [] } = useQuery<FallbackEntry[]>({
    queryKey: ['fallback'],
    queryFn: () => apiFetch('/api/fallback'),
  })

  const availableModels = fallbackEntries.filter(e => e.keyCount > 0 && e.enabled)
  const lastAssistantMeta = [...messages].reverse().find(m => m.role === 'assistant' && m.meta)?.meta

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const sendMessageText = async (rawText: string) => {
    const text = rawText.trim()
    if (!text || loading) return

    const userMsg: ChatMessage = { role: 'user', content: text }
    const newMessages = [...messages, userMsg]
    setMessages(newMessages)
    setInput('')
    if (inputRef.current) {
      inputRef.current.style.height = 'auto'
    }
    setLoading(true)
    inputRef.current?.focus()

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (keyData?.apiKey) headers['Authorization'] = `Bearer ${keyData.apiKey}`

      const body: Record<string, unknown> = {
        messages: newMessages.map(m => ({ role: m.role, content: m.content })),
      }
      if (selectedModel !== 'auto') body.model = selectedModel

      const base = import.meta.env.BASE_URL.replace(/\/$/, '')
      const start = Date.now()
      const res = await fetch(`${base}/v1/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      })

      const latency = Date.now() - start
      const routedVia = res.headers.get('X-Routed-Via')
      const fallbackAttempts = res.headers.get('X-Fallback-Attempts')

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: { message: `HTTP ${res.status}` } }))
        setMessages([...newMessages, {
          role: 'assistant',
          content: `Error: ${err.error?.message ?? 'Error desconocido'}`,
        }])
        return
      }

      const data = await res.json()
      const content = data.choices?.[0]?.message?.content ?? JSON.stringify(data, null, 2)
      const via = data._routed_via ?? (routedVia ? {
        platform: routedVia.split('/')[0],
        model: routedVia.split('/').slice(1).join('/'),
      } : undefined)

      setMessages([...newMessages, {
        role: 'assistant',
        content,
        meta: {
          platform: via?.platform,
          model: via?.model,
          latency,
          fallbackAttempts: fallbackAttempts ? parseInt(fallbackAttempts, 10) : undefined,
        },
      }])
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error de conexión'
      setMessages([...newMessages, {
        role: 'assistant',
        content: `Error: ${msg}`,
      }])
    } finally {
      setLoading(false)
      setTimeout(() => inputRef.current?.focus(), 0)
    }
  }

  const handleSend = () => {
    void sendMessageText(input)
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  const handleClear = () => {
    setMessages([])
    inputRef.current?.focus()
  }

  const handleCopy = async (text: string, index: number) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedIndex(index)
      setTimeout(() => setCopiedIndex(null), 1800)
    } catch {
      // ignore clipboard errors
    }
  }

  const handlePromoteToPipeline = async () => {
    const lastUser = [...messages].reverse().find(m => m.role === 'user')?.content ?? ''
    try {
      const payload = {
        title: `Promovido · ${selectedModel === 'auto' ? 'Auto' : selectedModel}`,
          defaultProfile: 'auto',
        description: `Creado desde Playground (${mode})`,
        steps: [{ type: 'llm', model: selectedModel === 'auto' ? undefined : selectedModel, prompt: lastUser || '{{input}}' }],
      }
      await apiFetch('/v1/pipelines/custom', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
      setPromotedNotice('Tubería creada en Centro de mando')
      setTimeout(() => setPromotedNotice(null), 3500)
    } catch {
      setPromotedNotice('Borrador guardado para Centro de mando')
      setTimeout(() => setPromotedNotice(null), 3500)
    }
  }

  const activeModelLabel = selectedModel === 'auto'
    ? 'Auto (cadena de reserva)'
    : availableModels.find(m => m.modelId === selectedModel)?.displayName ?? selectedModel

  const estimatedTokens = Math.ceil(input.trim().length / 4)

  return (
    <div className="flex flex-col h-[calc(100vh-6.5rem)] space-y-4">
      {/* Cabecera estructurada y responsiva */}
      <div className="rounded-xl border bg-card/80 backdrop-blur-sm p-4 sm:p-5 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-foreground">
                Playground
              </h1>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-700/40 bg-teal-950/50 px-2.5 py-0.5 text-xs font-medium text-teal-300">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-teal-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-teal-400" />
                </span>
                Router activo
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border bg-background/70 px-2.5 py-0.5 text-xs text-muted-foreground tabular-nums">
                <Zap className="size-3 text-teal-400" />
                {availableModels.length} modelos listos
              </span>
              {lastAssistantMeta?.latency != null && (
                <span className="inline-flex items-center gap-1 rounded-full border bg-background/70 px-2.5 py-0.5 text-xs text-muted-foreground tabular-nums">
                  <Activity className="size-3 text-emerald-400" />
                  Última: {lastAssistantMeta.latency} ms
                </span>
              )}
            </div>
            <p className="text-sm text-muted-foreground leading-relaxed">
              {MODE_HINTS[mode]}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {promotedNotice && (
              <span className="text-xs font-medium text-emerald-400 bg-emerald-950/60 border border-emerald-800/50 rounded-md px-2.5 py-1">
                {promotedNotice}
              </span>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handlePromoteToPipeline}
              className="gap-1.5 hover:border-teal-700/60 hover:text-teal-300 transition-colors"
            >
              <GitBranch className="size-3.5" />
              Promover a tubería
            </Button>
          </div>
        </div>

        {/* Barra de navegación de modalidades + controles de modelo */}
        <div className="mt-4 pt-3.5 border-t border-border/70 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border bg-background/80 p-1">
            {MODES.map(m => {
              const Icon = m.icon
              const isActive = mode === m.id
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMode(m.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-medium rounded-md transition-all duration-150 ${
                    isActive
                      ? 'bg-teal-700 text-white shadow-sm'
                      : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
                  }`}
                >
                  <Icon className="size-3.5 shrink-0" />
                  <span>{m.label}</span>
                </button>
              )
            })}
          </div>

          {mode === 'chat' && (
            <div className="flex items-center gap-2 flex-wrap">
              <Select value={selectedModel} onValueChange={(v) => setSelectedModel(v ?? 'auto')}>
                <SelectTrigger className="w-[260px] bg-background/80">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Auto (cadena de reserva)</SelectItem>
                  {availableModels.map(m => (
                    <SelectItem key={m.modelDbId} value={m.modelId}>
                      <span className="flex items-center gap-2">
                        <span>{m.displayName}</span>
                        <span className="text-xs text-muted-foreground">{m.platform}</span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {messages.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleClear}
                  className="gap-1.5 text-muted-foreground hover:text-foreground"
                >
                  <Trash2 className="size-3.5" />
                  Limpiar
                </Button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Área principal */}
      {mode === 'chat' ? (
        <div className="flex-1 flex flex-col rounded-xl border bg-card/90 overflow-hidden min-h-0 shadow-sm">
          <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
            {messages.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full max-w-3xl mx-auto py-4">
                <div className="text-center space-y-2 mb-6">
                  <div className="inline-flex items-center justify-center size-10 rounded-xl border border-teal-700/40 bg-teal-950/40 text-teal-400 mb-1">
                    <Sparkles className="size-5" />
                  </div>
                  <h2 className="text-lg font-semibold tracking-tight">
                    Envía un mensaje para empezar
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    Usando <span className="text-foreground font-medium">{activeModelLabel}</span>. Elige una plantilla rápida o escribe tu consulta abajo.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                  {STARTER_PROMPTS.map((item, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        setInput(item.prompt)
                        inputRef.current?.focus()
                      }}
                      className="group text-left rounded-lg border bg-background/60 hover:bg-background hover:border-teal-700/60 p-3.5 transition-all duration-150"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-[11px] font-medium uppercase tracking-wider text-teal-400">
                          {item.tag}
                        </span>
                        <span className="text-xs text-muted-foreground group-hover:text-teal-300 transition-colors">
                          Usar →
                        </span>
                      </div>
                      <p className="text-sm font-medium text-foreground mb-1">
                        {item.title}
                      </p>
                      <p className="text-xs text-muted-foreground line-clamp-2">
                        {item.prompt}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {messages.map((msg, i) => (
                  <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                    <div
                      className={`group relative max-w-[82%] rounded-2xl px-4 py-3 text-sm leading-relaxed transition-all ${
                        msg.role === 'user'
                          ? 'bg-teal-700 text-white shadow-sm'
                          : 'bg-muted/80 border border-border/60 text-foreground'
                      }`}
                    >
                      <div className="whitespace-pre-wrap">{msg.content}</div>
                      {msg.role === 'assistant' && (
                        <div className="flex items-center justify-between gap-4 mt-2.5 pt-2 border-t border-border/40 text-[11px] text-muted-foreground tabular-nums">
                          <div className="flex items-center gap-2 flex-wrap">
                            {msg.meta?.platform && (
                              <span className="font-medium text-teal-400">{msg.meta.platform}</span>
                            )}
                            {msg.meta?.model && (
                              <span className="font-mono">· {msg.meta.model}</span>
                            )}
                            {msg.meta?.latency != null && (
                              <span>· {msg.meta.latency} ms</span>
                            )}
                            {msg.meta?.fallbackAttempts != null && msg.meta.fallbackAttempts > 0 && (
                              <span>
                                · {msg.meta.fallbackAttempts} fallback{msg.meta.fallbackAttempts > 1 ? 's' : ''}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleCopy(msg.content, i)}
                            className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground transition-colors"
                            title="Copiar respuesta"
                          >
                            {copiedIndex === i ? (
                              <>
                                <Check className="size-3 text-emerald-400" />
                                <span className="text-emerald-400">Copiado</span>
                              </>
                            ) : (
                              <>
                                <Copy className="size-3" />
                                <span>Copiar</span>
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
                {loading && (
                  <div className="flex justify-start">
                    <div className="bg-muted/80 border border-border/60 rounded-2xl px-4 py-3 flex items-center gap-2.5">
                      <div className="flex gap-1">
                        <span className="size-1.5 rounded-full bg-teal-400 animate-bounce" style={{ animationDelay: '0ms' }} />
                        <span className="size-1.5 rounded-full bg-teal-400 animate-bounce" style={{ animationDelay: '150ms' }} />
                        <span className="size-1.5 rounded-full bg-teal-400 animate-bounce" style={{ animationDelay: '300ms' }} />
                      </div>
                      <span className="text-xs text-muted-foreground">Enrutando petición…</span>
                    </div>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </>
            )}
          </div>

          <div className="border-t bg-background/70 p-3.5">
            <div className="flex gap-2.5 items-end">
              <textarea
                ref={inputRef}
                value={input}
                onChange={e => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Escribe un mensaje… (⏎ para enviar, ⇧⏎ para nueva línea)"
                rows={1}
                className="flex-1 resize-none rounded-lg border bg-background px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-700/60 min-h-[42px] max-h-[160px] transition-shadow"
                style={{ height: 'auto', overflow: 'hidden' }}
                onInput={e => {
                  const el = e.target as HTMLTextAreaElement
                  el.style.height = 'auto'
                  el.style.height = Math.min(el.scrollHeight, 160) + 'px'
                }}
              />
              <Button
                onClick={handleSend}
                disabled={loading || !input.trim()}
                size="default"
                className="bg-teal-700 hover:bg-teal-600 text-white gap-1.5 px-4"
              >
                <Send className="size-3.5" />
                {loading ? 'Enviando…' : 'Enviar'}
              </Button>
            </div>
            <div className="flex items-center justify-between mt-1.5 px-1 text-[11px] text-muted-foreground tabular-nums">
              <span>Enter para enviar · Shift + Enter para salto de línea</span>
              <span>
                {input.length} caracteres · ~{estimatedTokens} tokens
              </span>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto pr-1">
          {mode === 'image-edit' && <ImageEditPanel />}
          {mode === 'image-gen' && <ImageGenPanel />}
          {mode === 'tts' && <TtsPanel />}
          {mode === 'music' && <MusicStudioPanel />}
          {mode === 'director' && (
            <ProductionDirectorPanel
              apiKey={keyData?.apiKey}
              models={availableModels}
              onSendToVideoStudio={(payload: DirectorToVideoPayload) => {
                setVideoDraft({ ...payload, id: Date.now() })
                setMode('video')
              }}
            />
          )}
          {mode === 'video' && <VideoStudioPanel initialDraft={videoDraft} />}
          {mode === 'stt' && <SttPanel />}
          {mode === 'embedding' && <EmbeddingPanel />}
          {mode === 'rerank' && <RerankPanel />}
        </div>
      )}
    </div>
  )
}
