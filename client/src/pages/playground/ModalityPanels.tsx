/**
 * Playground panels for the non-chat / non-image-edit modalities:
 * image generation, text-to-speech, speech-to-text, embeddings, rerank.
 *
 * Each panel is self-contained: it fetches the unified key, posts to the
 * matching /v1/* endpoint and renders the result. Styling matches the rest
 * of the dashboard — rounded card surfaces, teal accent, caption + value
 * typography.
 */
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'

function useApiKey() {
  const { data } = useQuery<{ apiKey: string }>({
    queryKey: ['unified-key'],
    queryFn: () => apiFetch('/api/settings/api-key'),
  })
  return data?.apiKey
}

function apiBase() {
  return import.meta.env.BASE_URL.replace(/\/$/, '')
}

function authHeaders(key?: string): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' }
  if (key) h['Authorization'] = `Bearer ${key}`
  return h
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader()
    fr.onload = () => resolve(fr.result as string)
    fr.onerror = () => reject(fr.error)
    fr.readAsDataURL(file)
  })
}

function PanelShell({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border bg-card p-5 space-y-4">
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="text-xs text-muted-foreground mt-0.5">{hint}</p>
      </div>
      {children}
    </div>
  )
}

function ErrorBox({ msg }: { msg: string }) {
  return (
    <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
      {msg}
    </div>
  )
}

function RoutedBadge({ via }: { via?: string }) {
  if (!via) return null
  return (
    <span className="text-[11px] text-muted-foreground tabular-nums">
      served by <span className="font-mono text-foreground">{via}</span>
    </span>
  )
}

// ──────────────────────────────────────────────────────────────────────
// Image generation — POST /v1/images/generations
// ──────────────────────────────────────────────────────────────────────
async function trimBottomAndDownload(src: string, filename: string, cropBottomRatio = 0.07) {
  try {
    const img = new Image();
    img.crossOrigin = "anonymous";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("img load error"));
      img.src = src;
    });
    const cleanH = Math.max(1, Math.round(img.naturalHeight * (1 - cropBottomRatio)));
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = cleanH;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, img.naturalWidth, cleanH, 0, 0, img.naturalWidth, cleanH);
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png", 1.0));
      if (blob) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        return;
      }
    }
  } catch {}
  const a = document.createElement("a");
  a.href = src;
  a.download = filename;
  a.target = "_blank";
  a.click();
}

export function ImageGenPanel() {
  const key = useApiKey()
  const [prompt, setPrompt] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [images, setImages] = useState<string[]>([])
  const [via, setVia] = useState<string>()

  async function run() {
    if (!prompt.trim() || loading) return
    setLoading(true); setError(''); setImages([]); setVia(undefined)
    try {
      const res = await fetch(`${apiBase()}/v1/images/generations`, {
        method: 'POST', headers: authHeaders(key),
        body: JSON.stringify({ prompt: prompt.trim(), n: 1, response_format: 'b64_json' }),
      })
      setVia(res.headers.get('X-Routed-Via') ?? undefined)
      const data = await res.json()
      if (!res.ok) { setError(data.error?.message ?? `HTTP ${res.status}`); return }
      const imgs = (data.data ?? [])
        .map((d: any) => d.b64_json ? `data:image/png;base64,${d.b64_json}` : d.url)
        .filter(Boolean)
      if (imgs.length === 0) { setError('No image returned'); return }
      setImages(imgs)
    } catch (e: any) { setError(e.message) }
    finally { setLoading(false) }
  }

  return (
    <PanelShell title="Image generation" hint="POST /v1/images/generations — text-to-image via the router.">
      <div className="space-y-2">
        <Label className="text-xs">Prompt</Label>
        <textarea
          value={prompt} onChange={e => setPrompt(e.target.value)}
          placeholder="A teal-roofed cabin by a calm lake at dawn…"
          rows={3}
          className="w-full resize-y rounded-md border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring/50"
        />
      </div>
      <div className="flex items-center gap-3">
        <Button onClick={run} disabled={loading || !prompt.trim()} size="sm">
          {loading ? 'Generating…' : 'Generate'}
        </Button>
        <RoutedBadge via={via} />
      </div>
      {error && <ErrorBox msg={error} />}
      {images.length > 0 && (
        <div className="grid grid-cols-2 gap-3">
          {images.map((src, i) => (
            <div key={i} className="space-y-2 rounded-md border p-2 bg-card">
              <div className="overflow-hidden rounded-md">
                <img
                  src={src}
                  alt={`Escena ${i + 1}`}
                  className="w-full origin-top scale-[1.08] transition-transform"
                />
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => trimBottomAndDownload(src, `manteka-escena-${i + 1}.png`)}
              >
                Descargar
              </Button>
            </div>
          ))}
        </div>
      )}
    </PanelShell>
  )
}

// ──────────────────────────────────────────────────────────────────────
// Text-to-speech — POST /v1/audio/speech (binary audio response)
// ──────────────────────────────────────────────────────────────────────
const TTS_VOICES = ['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer']

export function TtsPanel() {
  const key = useApiKey()
  const [text, setText] = useState('')
  const [voice, setVoice] = useState('alloy')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [audioUrl, setAudioUrl] = useState<string>()
  const [via, setVia] = useState<string>()

  async function run() {
    if (!text.trim() || loading) return
    setLoading(true); setError(''); setAudioUrl(undefined); setVia(undefined)
    try {
      const res = await fetch(`${apiBase()}/v1/audio/speech`, {
        method: 'POST', headers: authHeaders(key),
        body: JSON.stringify({ input: text.trim(), voice }),
      })
      setVia(res.headers.get('X-Routed-Via') ?? undefined)
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setError(data.error?.message ?? `HTTP ${res.status}`); return
      }
      const blob = await res.blob()
      setAudioUrl(URL.createObjectURL(blob))
    } catch (e: any) { setError(e.message) }
    finally { setLoading(false) }
  }

  return (
    <PanelShell title="Text-to-speech" hint="POST /v1/audio/speech — Cloudflare MeloTTS (en/es/fr/zh/ja/ko; no Turkish).">
      <div className="space-y-2">
        <Label className="text-xs">Text</Label>
        <textarea
          value={text} onChange={e => setText(e.target.value)}
          placeholder="Hello, this is a routed speech synthesis test."
          rows={3}
          className="w-full resize-y rounded-md border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring/50"
        />
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <Label className="text-xs">Voice</Label>
        <select
          value={voice} onChange={e => setVoice(e.target.value)}
          className="rounded-md border bg-background px-2 py-1 text-xs"
        >
          {TTS_VOICES.map(v => <option key={v} value={v}>{v}</option>)}
        </select>
      </div>
      <div className="flex items-center gap-3">
        <Button onClick={run} disabled={loading || !text.trim()} size="sm">
          {loading ? 'Synthesising…' : 'Synthesise'}
        </Button>
        <RoutedBadge via={via} />
      </div>
      {error && <ErrorBox msg={error} />}
      {audioUrl && (
        <div className="space-y-2">
          <audio controls src={audioUrl} className="w-full" />
          <a
            href={audioUrl}
            download="manteka-narracion.mp3"
            className="inline-flex h-8 items-center justify-center rounded-md border bg-background px-3 text-xs font-medium hover:bg-accent"
          >
            Descargar audio
          </a>
        </div>
      )}
    </PanelShell>
  )
}

// ──────────────────────────────────────────────────────────────────────
// Speech-to-text — POST /v1/audio/transcriptions (JSON, data-url audio)
// ──────────────────────────────────────────────────────────────────────
export function SttPanel() {
  const key = useApiKey()
  const [fileName, setFileName] = useState('')
  const [dataUrl, setDataUrl] = useState<string>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [text, setText] = useState<string>()
  const [via, setVia] = useState<string>()

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    if (!f) return
    setFileName(f.name); setText(undefined); setError('')
    try { setDataUrl(await fileToDataUrl(f)) }
    catch { setError('Could not read file') }
  }

  async function run() {
    if (!dataUrl || loading) return
    setLoading(true); setError(''); setText(undefined); setVia(undefined)
    try {
      const res = await fetch(`${apiBase()}/v1/audio/transcriptions`, {
        method: 'POST', headers: authHeaders(key),
        body: JSON.stringify({ audio: dataUrl }),
      })
      setVia(res.headers.get('X-Routed-Via') ?? undefined)
      const data = await res.json()
      if (!res.ok) { setError(data.error?.message ?? `HTTP ${res.status}`); return }
      setText(data.text ?? JSON.stringify(data))
    } catch (e: any) { setError(e.message) }
    finally { setLoading(false) }
  }

  return (
    <PanelShell title="Speech-to-text" hint="POST /v1/audio/transcriptions — Cloudflare Whisper. Upload an audio file.">
      <div className="space-y-2">
        <Label className="text-xs">Audio file</Label>
        <input
          type="file" accept="audio/*" onChange={onFile}
          className="block w-full text-xs file:mr-3 file:rounded-md file:border-0 file:bg-teal-700 file:px-3 file:py-1.5 file:text-white"
        />
        {fileName && <p className="text-[11px] text-muted-foreground">{fileName}</p>}
      </div>
      <div className="flex items-center gap-3">
        <Button onClick={run} disabled={loading || !dataUrl} size="sm">
          {loading ? 'Transcribing…' : 'Transcribe'}
        </Button>
        <RoutedBadge via={via} />
      </div>
      {error && <ErrorBox msg={error} />}
      {text != null && (
        <div className="rounded-md border bg-muted/50 px-3 py-2 text-sm whitespace-pre-wrap">{text}</div>
      )}
    </PanelShell>
  )
}

// ──────────────────────────────────────────────────────────────────────
// Embeddings — POST /v1/embeddings
// ──────────────────────────────────────────────────────────────────────
export function EmbeddingPanel() {
  const key = useApiKey()
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ dims: number; preview: number[]; model: string } | null>(null)

  async function run() {
    if (!input.trim() || loading) return
    setLoading(true); setError(''); setResult(null)
    try {
      const res = await fetch(`${apiBase()}/v1/embeddings`, {
        method: 'POST', headers: authHeaders(key),
        body: JSON.stringify({ input: input.trim() }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error?.message ?? `HTTP ${res.status}`); return }
      const vec: number[] = data.data?.[0]?.embedding ?? []
      if (vec.length === 0) { setError('No embedding returned'); return }
      setResult({ dims: vec.length, preview: vec.slice(0, 8), model: data.model ?? '?' })
    } catch (e: any) { setError(e.message) }
    finally { setLoading(false) }
  }

  return (
    <PanelShell title="Embeddings" hint="POST /v1/embeddings — vectorise text through the router.">
      <div className="space-y-2">
        <Label className="text-xs">Text</Label>
        <textarea
          value={input} onChange={e => setInput(e.target.value)}
          placeholder="The quick brown fox…"
          rows={3}
          className="w-full resize-y rounded-md border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring/50"
        />
      </div>
      <Button onClick={run} disabled={loading || !input.trim()} size="sm">
        {loading ? 'Embedding…' : 'Embed'}
      </Button>
      {error && <ErrorBox msg={error} />}
      {result && (
        <div className="rounded-md border bg-muted/50 px-3 py-2 space-y-1">
          <div className="flex gap-4 text-xs">
            <span className="text-muted-foreground">Model <span className="font-mono text-foreground">{result.model}</span></span>
            <span className="text-muted-foreground">Dimensions <span className="font-mono text-foreground">{result.dims}</span></span>
          </div>
          <div className="font-mono text-[11px] text-muted-foreground break-all">
            [{result.preview.map(n => n.toFixed(4)).join(', ')}, …]
          </div>
        </div>
      )}
    </PanelShell>
  )
}

// ──────────────────────────────────────────────────────────────────────
// Rerank — POST /v1/rerank
// ──────────────────────────────────────────────────────────────────────
export function RerankPanel() {
  const key = useApiKey()
  const [query, setQuery] = useState('')
  const [docs, setDocs] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [results, setResults] = useState<{ doc: string; score: number }[] | null>(null)

  async function run() {
    const documents = docs.split('\n').map(d => d.trim()).filter(Boolean)
    if (!query.trim() || documents.length === 0 || loading) return
    setLoading(true); setError(''); setResults(null)
    try {
      const res = await fetch(`${apiBase()}/v1/rerank`, {
        method: 'POST', headers: authHeaders(key),
        body: JSON.stringify({ query: query.trim(), documents }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error?.message ?? `HTTP ${res.status}`); return }
      const ranked = (data.results ?? [])
        .map((r: any) => ({ doc: documents[r.index] ?? `#${r.index}`, score: r.relevance_score ?? 0 }))
      if (ranked.length === 0) { setError('No results returned'); return }
      setResults(ranked)
    } catch (e: any) { setError(e.message) }
    finally { setLoading(false) }
  }

  return (
    <PanelShell title="Rerank" hint="POST /v1/rerank — Cohere reranking. One document per line.">
      <div className="space-y-2">
        <Label className="text-xs">Query</Label>
        <input
          value={query} onChange={e => setQuery(e.target.value)}
          placeholder="What is the capital of France?"
          className="w-full rounded-md border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring/50"
        />
      </div>
      <div className="space-y-2">
        <Label className="text-xs">Documents (one per line)</Label>
        <textarea
          value={docs} onChange={e => setDocs(e.target.value)}
          placeholder={'Paris is the capital of France.\nBerlin is the capital of Germany.\nThe Eiffel Tower is in Paris.'}
          rows={4}
          className="w-full resize-y rounded-md border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring/50"
        />
      </div>
      <Button onClick={run} disabled={loading || !query.trim() || !docs.trim()} size="sm">
        {loading ? 'Reranking…' : 'Rerank'}
      </Button>
      {error && <ErrorBox msg={error} />}
      {results && (
        <div className="space-y-1.5">
          {results.map((r, i) => (
            <div key={i} className="flex items-center gap-3 rounded-md border bg-muted/50 px-3 py-2">
              <span className="text-xs font-mono text-muted-foreground w-5">#{i + 1}</span>
              <span className="flex-1 text-sm truncate">{r.doc}</span>
              <span className="text-xs font-mono tabular-nums text-teal-700 dark:text-teal-400">
                {r.score.toFixed(4)}
              </span>
            </div>
          ))}
        </div>
      )}
    </PanelShell>
  )
}

// ──────────────────────────────────────────────────────────────────────
// Music & DJ Studio — POST /v1/audio/music (binary audio response)
// ──────────────────────────────────────────────────────────────────────
const MUSIC_TIERS: { id: 'amateur' | 'normal' | 'profesional'; label: string; desc: string }[] = [
  { id: 'amateur',     label: 'Amateur',     desc: 'Boceto rápido y ligero' },
  { id: 'normal',      label: 'Normal',      desc: 'Base equilibrada para escenas' },
  { id: 'profesional', label: 'Profesional', desc: 'Mayor detalle y masterización' },
]

const MUSIC_MODES: { id: 'text-to-music' | 'reinterpret' | 'dj-remix'; label: string }[] = [
  { id: 'text-to-music', label: 'Desde texto' },
  { id: 'reinterpret',   label: 'Reinterpretar audio / MIDI' },
  { id: 'dj-remix',      label: 'Adaptar para DJ (BPM / Camelot)' },
]

const CAMELOT_KEYS = [
  '', '1A', '1B', '2A', '2B', '3A', '3B', '4A', '4B',
  '5A', '5B', '6A', '6B', '7A', '7B', '8A', '8B',
  '9A', '9B', '10A', '10B', '11A', '11B', '12A', '12B',
]

export function MusicStudioPanel() {
  const key = useApiKey()
  const [prompt, setPrompt] = useState('')
  const [tier, setTier] = useState<'amateur' | 'normal' | 'profesional'>('normal')
  const [studioMode, setStudioMode] = useState<'text-to-music' | 'reinterpret' | 'dj-remix'>('text-to-music')
  const [bpm, setBpm] = useState('')
  const [camelot, setCamelot] = useState('')
  const [durationSec, setDurationSec] = useState('18')
  const [audioDataUrl, setAudioDataUrl] = useState('')
  const [sourceName, setSourceName] = useState('')
  const [audioUrl, setAudioUrl] = useState('')
  const [extension, setExtension] = useState('mp3')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [via, setVia] = useState('')

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setSourceName(file.name)
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAudioDataUrl(reader.result)
      }
    }
    reader.readAsDataURL(file)
  }

  const run = async () => {
    setLoading(true); setError(''); setVia(''); setAudioUrl('')
    try {
      const parsedBpm = bpm.trim() ? Number(bpm) : undefined
      const parsedDuration = durationSec.trim() ? Number(durationSec) : undefined
      const body: Record<string, unknown> = {
        prompt: prompt.trim(),
        tier,
        mode: studioMode,
        duration_sec: parsedDuration && Number.isFinite(parsedDuration) ? parsedDuration : undefined,
        bpm: parsedBpm && Number.isFinite(parsedBpm) ? parsedBpm : undefined,
        camelot: camelot || undefined,
      }
      if (audioDataUrl) {
        body.audio = audioDataUrl
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (key) {
        headers['Authorization'] = `Bearer ${key}`
        headers['x-api-key'] = key
      }
      const res: Response = await fetch('/v1/audio/music', {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      })

      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        throw new Error(j.error?.message || `HTTP ${res.status}`)
      }
      setVia(res.headers.get('X-Routed-Via') || `local-studio/${tier}`)
      const ct = res.headers.get('Content-Type') || 'audio/mpeg'
      setExtension(ct.includes('wav') ? 'wav' : 'mp3')
      const blob = await res.blob()
      setAudioUrl(URL.createObjectURL(blob))
    } catch (e: any) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <PanelShell
      title="Estudio de Música, MIDI y DJ"
      hint="Genera pistas desde texto en niveles Amateur, Normal o Profesional, reinterpreta audio o MIDI y ajusta BPM o clave Camelot para tu mesa de DJ."
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">Nivel de calidad</label>
          <select
            value={tier}
            onChange={e => setTier(e.target.value as 'amateur' | 'normal' | 'profesional')}
            className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
          >
            {MUSIC_TIERS.map(t => (
              <option key={t.id} value={t.id}>{t.label} — {t.desc}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">Modo de estudio</label>
          <select
            value={studioMode}
            onChange={e => setStudioMode(e.target.value as 'text-to-music' | 'reinterpret' | 'dj-remix')}
            className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
          >
            {MUSIC_MODES.map(m => (
              <option key={m.id} value={m.id}>{m.label}</option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">BPM</label>
            <input
              type="number"
              min={60}
              max={190}
              value={bpm}
              onChange={e => setBpm(e.target.value)}
              placeholder="120"
              className="h-9 w-full rounded-md border bg-background px-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">Camelot</label>
            <select
              value={camelot}
              onChange={e => setCamelot(e.target.value)}
              className="h-9 w-full rounded-md border bg-background px-1.5 text-sm"
            >
              {CAMELOT_KEYS.map(ck => (
                <option key={ck || 'auto'} value={ck}>{ck || 'Auto'}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">Segs</label>
            <input
              type="number"
              min={4}
              max={120}
              value={durationSec}
              onChange={e => setDurationSec(e.target.value)}
              className="h-9 w-full rounded-md border bg-background px-2 text-sm"
            />
          </div>
        </div>
      </div>

      <div>
        <label className="block text-xs font-medium text-muted-foreground mb-1">
          Audio, instrumento o archivo MIDI de referencia (opcional)
        </label>
        <input
          type="file"
          accept="audio/*,.mid,.midi"
          onChange={onFileChange}
          className="block w-full text-xs text-muted-foreground file:mr-3 file:rounded-md file:border file:bg-background file:px-3 file:py-1.5 file:text-xs file:font-medium hover:file:bg-accent"
        />
        {sourceName && (
          <p className="mt-1 text-xs text-muted-foreground">Cargado: {sourceName}</p>
        )}
      </div>

      <div>
        <label className="block text-xs font-medium text-muted-foreground mb-1">
          Descripción musical, variación o dirección de sesión DJ
        </label>
        <textarea
          value={prompt}
          onChange={e => setPrompt(e.target.value)}
          placeholder="Banda sonora histórica solemne con percusión grave y cuerdas, o base melódica de club con variación original..."
          rows={3}
          className="w-full resize-y rounded-md border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring/50"
        />
      </div>

      <div className="flex items-center gap-3">
        <Button onClick={run} disabled={loading || !prompt.trim()} size="sm">
          {loading ? 'Generando pista…' : 'Generar música'}
        </Button>
        <RoutedBadge via={via} />
      </div>

      {error && <ErrorBox msg={error} />}
      {audioUrl && (
        <div className="space-y-2">
          <audio controls src={audioUrl} className="w-full" />
          <a
            href={audioUrl}
            download={`manteka-studio-${tier}.${extension}`}
            className="inline-flex h-8 items-center justify-center rounded-md border bg-background px-3 text-xs font-medium hover:bg-accent"
          >
            Descargar pista (.{extension})
          </a>
        </div>
      )}
    </PanelShell>
  )
}
