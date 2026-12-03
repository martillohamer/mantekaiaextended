import { useEffect } from "react"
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
  const [aspectRatio, setAspectRatio] = useState('9:16')
  const [style, setStyle] = useState('viral-tiktok')
  const [revisedPrompt, setRevisedPrompt] = useState<string | null>(null)
  const [cacheState, setCacheState] = useState<string | undefined>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [images, setImages] = useState<string[]>([])
  const [via, setVia] = useState<string>()

  async function run() {
    if (!prompt.trim() || loading) return
    setLoading(true); setError(''); setImages([]); setVia(undefined); setRevisedPrompt(null); setCacheState(undefined)
    try {
      const res = await fetch(`${apiBase()}/v1/images/generations`, {
        method: 'POST', headers: authHeaders(key),
        body: JSON.stringify({
          prompt: prompt.trim(),
          aspect_ratio: aspectRatio,
          style,
          n: 1,
          response_format: 'b64_json',
        }),
      })
      setVia(res.headers.get('X-Routed-Via') ?? undefined)
      setCacheState(res.headers.get('X-Cache') ?? undefined)
      const data = await res.json()
      if (!res.ok) { setError(data.error?.message ?? `HTTP ${res.status}`); return }
      setRevisedPrompt(data.data?.[0]?.revised_prompt ?? null)
      const imgs = (data.data ?? [])
        .map((d: any) => d.b64_json ? `data:image/png;base64,${d.b64_json}` : d.url)
        .filter(Boolean)
      if (imgs.length === 0) { setError('No image returned'); return }
      setImages(imgs)
    } catch (e: any) { setError(e.message) }
    finally { setLoading(false) }
  }

  return (
    <PanelShell title="Image generation" hint="POST /v1/images/generations — social presets, aspect ratios & LRU cache.">
      <div className="space-y-2">
        <Label className="text-xs">Prompt</Label>
        <textarea
          value={prompt} onChange={e => setPrompt(e.target.value)}
          placeholder="A teal-roofed cabin by a calm lake at dawn…"
          rows={3}
          className="w-full resize-y rounded-md border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring/50"
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label className="text-xs">Aspect Ratio</Label>
          <select
            value={aspectRatio}
            onChange={e => setAspectRatio(e.target.value)}
            className="w-full rounded-md border bg-background px-2.5 py-1.5 text-xs"
          >
            <option value="9:16">9:16 (TikTok / Reels / Shorts)</option>
            <option value="16:9">16:9 (YouTube Thumbnail)</option>
            <option value="4:5">4:5 (Instagram / Facebook Feed)</option>
            <option value="1:1">1:1 (Square)</option>
            <option value="21:9">21:9 (Cinematic Banner)</option>
          </select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Viral Style</Label>
          <select
            value={style}
            onChange={e => setStyle(e.target.value)}
            className="w-full rounded-md border bg-background px-2.5 py-1.5 text-xs"
          >
            <option value="viral-tiktok">Viral TikTok</option>
            <option value="youtube-thumbnail">YouTube Thumbnail</option>
            <option value="instagram-editorial">Instagram Editorial</option>
            <option value="facebook-viral">Facebook Viral</option>
            <option value="cinematic">Cinematic</option>
            <option value="photorealistic">Photorealistic</option>
          </select>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <Button onClick={run} disabled={loading || !prompt.trim()} size="sm">
          {loading ? 'Generating…' : 'Generate'}
        </Button>
        <RoutedBadge via={via} />
        {cacheState && <span className="text-[11px] font-mono text-muted-foreground">Cache: {cacheState}</span>}
      </div>
      {revisedPrompt && (
        <p className="text-[11px] text-muted-foreground rounded-md border bg-muted/40 px-2.5 py-1.5">
          <strong className="font-medium text-foreground">Revised prompt:</strong> {revisedPrompt}
        </p>
      )}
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
// ──────────────────────────────────────────────────────────────────────
// Music & DJ Studio — POST /v1/audio/music (binary audio response)
// ──────────────────────────────────────────────────────────────────────
const MUSIC_TIERS: { id: 'amateur' | 'normal' | 'profesional'; label: string; desc: string }[] = [
  { id: 'amateur',     label: 'Amateur',     desc: 'Boceto rápido y ligero' },
  { id: 'normal',      label: 'Normal',      desc: 'Base equilibrada para escenas' },
  { id: 'profesional', label: 'Profesional', desc: 'Mayor detalle y masterización' },
]

const MUSIC_MODES: { id: 'text-to-music' | 'style-transform' | 'reinterpret' | 'dj-remix'; label: string }[] = [
  { id: 'text-to-music',   label: 'Desde texto' },
  { id: 'style-transform', label: 'Transformar a otro estilo' },
  { id: 'reinterpret',     label: 'Reinterpretar audio / MIDI' },
  { id: 'dj-remix',        label: 'Adaptar para DJ (BPM / Camelot)' },
]

const MUSIC_STYLE_GROUPS: { group: string; styles: string[] }[] = [
  {
    group: 'Pop y urbana',
    styles: [
      'Pop', 'Pop rock', 'Dance-pop', 'Electropop', 'Synth-pop', 'Indie pop', 'K-pop', 'J-pop',
      'Hip hop', 'Rap', 'Trap', 'Drill', 'R&B', 'Soul', 'Funk', 'Disco', 'Reguetón', 'Dembow',
      'Dancehall', 'Afrobeats', 'Hyperpop',
    ],
  },
  {
    group: 'Rock y metal',
    styles: [
      'Rock and roll', 'Rock', 'Rock alternativo', 'Indie rock', 'Punk', 'Post-punk', 'Grunge',
      'Hard rock', 'Heavy metal', 'Thrash metal', 'Death metal', 'Black metal', 'Power metal',
      'Metal progresivo', 'Metal industrial', 'Rock progresivo', 'Rock psicodélico', 'Rockabilly',
      'Surf rock', 'Garaje rock',
    ],
  },
  {
    group: 'Electrónica y baile',
    styles: [
      'House', 'Deep house', 'Tech house', 'Techno', 'Trance', 'Psytrance', 'Drum and bass',
      'Jungle', 'Dubstep', 'Breakbeat', 'Electro', 'Ambient', 'Chillout', 'Downtempo', 'IDM',
      'Hardstyle', 'Eurodance', 'Italo disco', 'Música industrial', 'Música experimental',
    ],
  },
  {
    group: 'Jazz, blues y soul',
    styles: [
      'Blues', 'Blues eléctrico', 'Rhythm and blues (R&B)', 'Jazz', 'Swing', 'Bebop', 'Cool jazz',
      'Jazz fusión', 'Smooth jazz', 'Big band', 'Neo soul', 'Gospel', 'Doo-wop', 'Motown',
    ],
  },
  {
    group: 'Folclore y música tradicional',
    styles: [
      'Flamenco', 'Bulerías', 'Fandango', 'Jota', 'Muñeira', 'Fado', 'Folk', 'Folk rock',
      'Música celta', 'Country', 'Bluegrass', 'Americana', 'Mariachi', 'Ranchera', 'Corridos',
      'Norteño', 'Vallenato', 'Trova', 'Bolero', 'Música andina', 'Música árabe', 'Música india',
      'Música africana tradicional',
    ],
  },
  {
    group: 'Ritmos latinos y caribeños',
    styles: [
      'Salsa', 'Son cubano', 'Mambo', 'Cha-cha-chá', 'Rumba', 'Bachata', 'Merengue', 'Cumbia',
      'Tango', 'Milonga', 'Samba', 'Bossa nova', 'Forró', 'Axé', 'Sertanejo', 'Ska', 'Reggae',
      'Calypso', 'Soca', 'Zouk', 'Plena', 'Bomba',
    ],
  },
  {
    group: 'Clásica, cinematográfica y otras',
    styles: [
      'Música clásica', 'Barroco', 'Clasicismo', 'Romanticismo', 'Ópera', 'Música de cámara',
      'Sinfónica', 'Banda sonora', 'Música de videojuegos', 'Marcha', 'Himno', 'Música religiosa',
      'Música coral', 'Música de vanguardia', 'Lo-fi', 'Soundtrack',
    ],
  },
]

const CAMELOT_KEYS = [
  '', '1A', '1B', '2A', '2B', '3A', '3B', '4A', '4B',
  '5A', '5B', '6A', '6B', '7A', '7B', '8A', '8B',
  '9A', '9B', '10A', '10B', '11A', '11B', '12A', '12B',
]

const DURATION_PRESETS = [15, 30, 60, 120, 180, 300]

function pcmWavBufferFromAudioBuffer(audioBuf: AudioBuffer): ArrayBuffer {
  const numChannels = Math.min(2, audioBuf.numberOfChannels || 1)
  const sampleRate = audioBuf.sampleRate || 44100
  const length = audioBuf.length
  const bytesPerSample = 2
  const blockAlign = numChannels * bytesPerSample
  const dataSize = length * blockAlign
  const out = new ArrayBuffer(44 + dataSize)
  const view = new DataView(out)

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i))
  }

  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, numChannels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * blockAlign, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, 16, true)
  writeStr(36, 'data')
  view.setUint32(40, dataSize, true)

  let offset = 44
  for (let i = 0; i < length; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, audioBuf.getChannelData(ch)[i] || 0))
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
      offset += 2
    }
  }
  return out
}

export function MusicStudioPanel() {
  const key = useApiKey()
  const [prompt, setPrompt] = useState('')
  const [tier, setTier] = useState<'amateur' | 'normal' | 'profesional'>('normal')
  const [studioMode, setStudioMode] = useState<'text-to-music' | 'style-transform' | 'reinterpret' | 'dj-remix'>('text-to-music')
  const [genre, setGenre] = useState('Banda sonora')
  const [targetGenre, setTargetGenre] = useState('Techno')
  const [bpm, setBpm] = useState('')
  const [camelot, setCamelot] = useState('')
  const [durationSec, setDurationSec] = useState('60')
  const [audioDataUrl, setAudioDataUrl] = useState('')
  const [sourceName, setSourceName] = useState('')
  const [audioUrl, setAudioUrl] = useState('')
  const [mp3DownloadUrl, setMp3DownloadUrl] = useState('')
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

  const prepareDownloadUrls = async (blob: Blob, ext: string) => {
    const primaryUrl = URL.createObjectURL(blob)
    setAudioUrl(primaryUrl)
    setExtension(ext)

    if (ext === 'mp3') {
      setMp3DownloadUrl(primaryUrl)
      return
    }

    try {
      const arr = await blob.arrayBuffer()
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      if (AudioCtx) {
        const ctx = new AudioCtx()
        const decoded = await ctx.decodeAudioData(arr.slice(0))
        const wavBytes = pcmWavBufferFromAudioBuffer(decoded)
        const mp3Blob = new Blob([wavBytes], { type: 'audio/mpeg' })
        setMp3DownloadUrl(URL.createObjectURL(mp3Blob))
        await ctx.close().catch(() => {})
        return
      }
    } catch {
      // Fallback to primary blob URL if browser decoding is unavailable
    }
    setMp3DownloadUrl(primaryUrl)
  }

  const run = async () => {
    setLoading(true); setError(''); setVia(''); setAudioUrl(''); setMp3DownloadUrl('')
    try {
      const parsedBpm = bpm.trim() ? Number(bpm) : undefined
      const parsedDuration = durationSec.trim() ? Number(durationSec) : undefined
      const body: Record<string, unknown> = {
        prompt: prompt.trim(),
        tier,
        mode: studioMode,
        genre: genre || undefined,
        target_genre: studioMode === 'style-transform' ? targetGenre : undefined,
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

      const res: Response = await fetch(`${apiBase()}/v1/audio/music`, {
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
      const ext = ct.includes('wav') ? 'wav' : 'mp3'
      const blob = await res.blob()
      await prepareDownloadUrls(blob, ext)
    } catch (e: any) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  const activeStyleSlug = (studioMode === 'style-transform' ? targetGenre : genre)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'pista'

  return (
    <PanelShell
      title="Estudio de Música, Estilos, MIDI y DJ"
      hint="Crea pistas largas (hasta 300s) en niveles Amateur, Normal o Profesional, elige entre decenas de estilos, transforma géneros o reinterpreta audio/MIDI para tu mesa de DJ."
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
            onChange={e => setStudioMode(e.target.value as 'text-to-music' | 'style-transform' | 'reinterpret' | 'dj-remix')}
            className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
          >
            {MUSIC_MODES.map(m => (
              <option key={m.id} value={m.id}>{m.label}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">
            {studioMode === 'style-transform' ? 'Estilo origen' : 'Estilo musical'}
          </label>
          <select
            value={genre}
            onChange={e => setGenre(e.target.value)}
            className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
          >
            {MUSIC_STYLE_GROUPS.map(g => (
              <optgroup key={g.group} label={g.group}>
                {g.styles.map(st => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">
            {studioMode === 'style-transform' ? 'Transformar a estilo' : 'Duración (5–300s)'}
          </label>
          {studioMode === 'style-transform' ? (
            <select
              value={targetGenre}
              onChange={e => setTargetGenre(e.target.value)}
              className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
            >
              {MUSIC_STYLE_GROUPS.map(g => (
                <optgroup key={g.group} label={g.group}>
                  {g.styles.map(st => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          ) : (
            <input
              type="number"
              min={5}
              max={300}
              value={durationSec}
              onChange={e => setDurationSec(e.target.value)}
              className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
            />
          )}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium text-muted-foreground mr-1">Duración rápida:</span>
          {DURATION_PRESETS.map(sec => (
            <button
              key={sec}
              type="button"
              onClick={() => setDurationSec(String(sec))}
              className={`h-7 rounded-md border px-2 text-xs font-medium ${
                Number(durationSec) === sec ? 'bg-primary text-primary-foreground' : 'bg-background hover:bg-accent'
              }`}
            >
              {sec >= 60 ? `${sec / 60}m` : `${sec}s`}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">BPM</label>
            <input
              type="number"
              min={50}
              max={200}
              value={bpm}
              onChange={e => setBpm(e.target.value)}
              placeholder="Auto"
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
            <label className="block text-xs font-medium text-muted-foreground mb-1">Segundos</label>
            <input
              type="number"
              min={5}
              max={300}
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
          Descripción musical, transformación de estilo o dirección para sesión DJ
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
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={audioUrl}
              download={`manteka-${activeStyleSlug}-${tier}.${extension}`}
              className="inline-flex h-8 items-center justify-center rounded-md border bg-background px-3 text-xs font-medium hover:bg-accent"
            >
              Descargar pista (.{extension})
            </a>
            <a
              href={mp3DownloadUrl || audioUrl}
              download={`manteka-${activeStyleSlug}-${tier}.mp3`}
              className="inline-flex h-8 items-center justify-center rounded-md border bg-background px-3 text-xs font-medium hover:bg-accent"
            >
              Descargar MP3 (.mp3)
            </a>
          </div>
        </div>
      )}
    </PanelShell>
  )
}


// ──────────────────────────────────────────────────────────────────────
export interface VideoStudioDraft {
  id: number;
  title?: string;
  script?: string;
  aspectRatio?: "16:9" | "9:16" | "1:1";
  images?: string[];
}

// Video Studio — POST /v1/video/studio (binary video/mp4 response)
// ──────────────────────────────────────────────────────────────────────
export function VideoStudioPanel({ initialDraft }: { initialDraft?: VideoStudioDraft | null }) {
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16' | '1:1'>('16:9')
  const [voice, setVoice] = useState<'alloy' | 'echo' | 'fable' | 'onyx' | 'nova' | 'shimmer'>('onyx')
  const [speechRate, setSpeechRate] = useState(1.0)
  const [musicVolume, setMusicVolume] = useState(0.22)

  const key = useApiKey()
  const [title, setTitle] = useState('Guerra de la Triple Alianza')
  const [script, setScript] = useState(
    'A mediados del siglo diecinueve, Paraguay era una excepción en Sudamérica: sin deuda externa, con altos hornos propios, telégrafo y uno de los primeros ferrocarriles del continente.\n\nEn 1865, el equilibrio de la Cuenca del Plata saltó por los aires. Brasil, Argentina y Uruguay firmaron el Tratado de la Triple Alianza contra el gobierno de Francisco Solano López.\n\nDurante cinco años, el ejército paraguayo resistió en fortalezas como Humaitá y en batallas devastadoras como Tuyutí y Curupayty.\n\nTras la caída de Asunción y la batalla final en Cerro Corá en 1870, Paraguay quedó despoblado y en ruinas, dejando una huella imborrable en la historia de América.'
  )
  const [tier, setTier] = useState<'amateur' | 'normal' | 'profesional'>('normal')
  const [musicGenre, setMusicGenre] = useState('Banda sonora')
  const [musicPrompt, setMusicPrompt] = useState('')
  const [burnSubtitles, setBurnSubtitles] = useState(true)
  const [enableDucking, setEnableDucking] = useState(true)
  const [uploadedImages, setUploadedImages] = useState<string[]>([])
  const [fileNames, setFileNames] = useState<string[]>([])

  useEffect(() => {
    if (!initialDraft) return
    if (initialDraft.title) setTitle(initialDraft.title)
    if (initialDraft.script) setScript(initialDraft.script)
    if (initialDraft.aspectRatio) setAspectRatio(initialDraft.aspectRatio)
    if (initialDraft.images && initialDraft.images.length > 0) {
      setUploadedImages(initialDraft.images.slice(0, 8))
      setFileNames(initialDraft.images.slice(0, 8).map((_, idx) => `director-scene-${idx + 1}.png`))
    }
  }, [initialDraft])
  const [videoUrl, setVideoUrl] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [via, setVia] = useState('')

  const onImagesChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 8)
    if (!files.length) return
    setFileNames(files.map(f => f.name))

    const readOne = (file: File) =>
      new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('No se pudo leer imagen')))
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(file)
      })

    const dataUrls = await Promise.all(files.map(readOne))
    setUploadedImages(dataUrls)
  }

  const run = async () => {
    setLoading(true); setError(''); setVia(''); setVideoUrl('')
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (key) {
        headers['Authorization'] = `Bearer ${key}`
        headers['x-api-key'] = key
      }

      const res: Response = await fetch(`${apiBase()}/v1/video/studio`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title: title.trim() || undefined,
          script: script.trim(),
          tier,
          aspect_ratio: aspectRatio,
          voice,
          speech_rate: speechRate,
          music_volume: musicVolume,
          music_genre: musicGenre,
          music_prompt: musicPrompt.trim() || undefined,
          burn_subtitles: burnSubtitles,
          enable_ducking: enableDucking,
          images: uploadedImages.length ? uploadedImages : undefined,
        }),
      })

      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        throw new Error(j.error?.message || `HTTP ${res.status}`)
      }

      setVia(res.headers.get('X-Routed-Via') || `local-video-studio/${tier}`)
      const blob = await res.blob()
      setVideoUrl(URL.createObjectURL(blob))
    } catch (e: any) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <PanelShell
      title="Video Studio Todo-en-Uno (.mp4)"
      hint="Sube tus imágenes o deja que las genere automáticamente, pega tu guion, elige el estilo musical y genera el .mp4 final con movimiento suave, subtítulos quemados opcionales y ducking en ffmpeg."
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">Título del vídeo</label>
          <input
            type="text"
            value={title}
            onChange={e => setTitle(e.target.value)}
            className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">Calidad de render</label>
          <select
            value={tier}
            onChange={e => setTier(e.target.value as 'amateur' | 'normal' | 'profesional')}
            className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
          >
            <option value="amateur">Amateur — 540p rápido</option>
            <option value="normal">Normal — 720p equilibrado</option>
            <option value="profesional">Profesional — 720p 30fps master</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">Estilo musical de fondo</label>
          <select
            value={musicGenre}
            onChange={e => setMusicGenre(e.target.value)}
            className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
          >
            {MUSIC_STYLE_GROUPS.map(g => (
              <optgroup key={g.group} label={g.group}>
                {g.styles.map(st => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">
            Imágenes de escena (opcional — si no subes o faltan, se generan solas)
          </label>
          <input
            type="file"
            accept="image/*"
            multiple
            onChange={onImagesChange}
            className="block w-full text-xs text-muted-foreground file:mr-3 file:rounded-md file:border file:bg-background file:px-3 file:py-1.5 file:text-xs file:font-medium hover:file:bg-accent"
          />
          {fileNames.length > 0 && (
            <p className="mt-1 text-xs text-muted-foreground">
              {fileNames.length} imagen(es): {fileNames.join(', ')}
            </p>
          )}
        </div>

        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">
            Dirección extra para la música (opcional)
          </label>
          <input
            type="text"
            value={musicPrompt}
            onChange={e => setMusicPrompt(e.target.value)}
            placeholder="Ej. Percusión grave solemne y cuerdas dramáticas..."
            className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
          />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">Formato / Aspecto</label>
          <select
            value={aspectRatio}
            onChange={e => setAspectRatio(e.target.value as '16:9' | '9:16' | '1:1')}
            className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
          >
            <option value="16:9">16:9 (Horizontal)</option>
            <option value="9:16">9:16 (Vertical · TikTok/Reels)</option>
            <option value="1:1">1:1 (Cuadrado)</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">Voz TTS</label>
          <select
            value={voice}
            onChange={e => setVoice(e.target.value as 'alloy' | 'echo' | 'fable' | 'onyx' | 'nova' | 'shimmer')}
            className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
          >
            <option value="onyx">Onyx (grave / narración)</option>
            <option value="nova">Nova (clara / dinámica)</option>
            <option value="alloy">Alloy (neutra)</option>
            <option value="echo">Echo (cálida)</option>
            <option value="fable">Fable (editorial)</option>
            <option value="shimmer">Shimmer (ágil)</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">
            Velocidad voz ({speechRate.toFixed(1)}x)
          </label>
          <input
            type="range"
            min={0.7}
            max={1.4}
            step={0.1}
            value={speechRate}
            onChange={e => setSpeechRate(Number(e.target.value))}
            className="mt-2 w-full accent-primary"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">
            Volumen música ({Math.round(musicVolume * 100)}%)
          </label>
          <input
            type="range"
            min={0.05}
            max={0.6}
            step={0.01}
            value={musicVolume}
            onChange={e => setMusicVolume(Number(e.target.value))}
            className="mt-2 w-full accent-primary"
          />
        </div>
      </div>

      <div>
        <label className="block text-xs font-medium text-muted-foreground mb-1">
          Guion narrado (separa bloques con línea en blanco para controlar cada escena)
        </label>
        <textarea
          value={script}
          onChange={e => setScript(e.target.value)}
          rows={6}
          className="w-full resize-y rounded-md border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring/50"
        />
      </div>

      <div className="flex flex-wrap items-center gap-5 text-xs">
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={burnSubtitles}
            onChange={e => setBurnSubtitles(e.target.checked)}
            className="h-4 w-4 rounded border"
          />
          <span>Subtítulos quemados en el vídeo</span>
        </label>

        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={enableDucking}
            onChange={e => setEnableDucking(e.target.checked)}
            className="h-4 w-4 rounded border"
          />
          <span>Ducking automático de música bajo la voz (ffmpeg)</span>
        </label>
      </div>

      <div className="flex items-center gap-3">
        <Button onClick={run} disabled={loading || script.trim().length < 10} size="sm">
          {loading ? 'Ensamblando .mp4…' : 'Generar vídeo (.mp4)'}
        </Button>
        <RoutedBadge via={via} />
      </div>

      {error && <ErrorBox msg={error} />}
      {videoUrl && (
        <div className="space-y-2">
          <video controls src={videoUrl} className="w-full rounded-md border bg-black" />
          <a
            href={videoUrl}
            download="manteka-video-studio.mp4"
            className="inline-flex h-8 items-center justify-center rounded-md border bg-background px-3 text-xs font-medium hover:bg-accent"
          >
            Descargar vídeo (.mp4)
          </a>
        </div>
      )}
    </PanelShell>
  )
}
