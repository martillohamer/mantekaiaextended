import { useState } from 'react'
import { Clapperboard, Copy, Check, Sparkles, Film, Eye } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

interface ScenePlanItem {
  sceneNumber: number
  beat: string
  durationSec: number
  narration: string
  onScreenText: string
  cameraShot: string
  cameraMovement: string
  lighting: string
  subjectAction: string
  imagePrompt: string
  motionPrompt: string
  negativePrompt: string
  wanMode: string
  imageUrl?: string
  routedVia?: string
}

interface DirectorPlanResult {
  title: string
  platform: string
  aspectRatio: string
  recommendedSize: string
  style: string
  directedBy: 'llm' | 'fallback'
  modelUsed: string
  visualAnchor: string
  totalDurationSec: number
  hookSummary: string
  fullScript: string
  scenes: ScenePlanItem[]
  wanExportManifest: Record<string, unknown>
}

export interface DirectorToVideoPayload {
  title: string
  script: string
  aspectRatio: "16:9" | "9:16" | "1:1"
  images?: string[]
}

interface Props {
  apiKey?: string
  models?: Array<{ modelId: string; displayName: string; platform: string }>
  onSendToVideoStudio?: (payload: DirectorToVideoPayload) => void
}

export default function ProductionDirectorPanel({ apiKey, models = [], onSendToVideoStudio }: Props) {
  const [topic, setTopic] = useState('')
  const [platform, setPlatform] = useState('tiktok')
  const [style, setStyle] = useState('high-retention-viral')
  const [mode, setMode] = useState('i2v')
  const [language, setLanguage] = useState<'es' | 'en'>('es')
  const [sceneCount, setSceneCount] = useState(4)
  const [durationSec, setDurationSec] = useState(20)
  const [selectedModel, setSelectedModel] = useState('auto')
  const [generateImages, setGenerateImages] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [plan, setPlan] = useState<DirectorPlanResult | null>(null)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  const copyText = (key: string, value: string) => {
    navigator.clipboard.writeText(value)
    setCopiedKey(key)
    setTimeout(() => setCopiedKey(null), 1800)
  }

  const handleGenerate = async () => {
    if (!topic.trim() || loading) return
    setLoading(true)
    setError(null)
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`
      const base = import.meta.env.BASE_URL.replace(/\/$/, '')
      const res = await fetch(`${base}/v1/production/director`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          topic: topic.trim(),
          platform,
          style,
          mode,
          language,
          scene_count: sceneCount,
          duration_sec: durationSec,
          generate_images: generateImages,
          model: selectedModel !== 'auto' ? selectedModel : undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data?.error?.message || `Error ${res.status}`)
      }
      setPlan(data.plan)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al generar el plan de dirección')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-4 pb-6">
      <div className="rounded-xl border bg-card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clapperboard className="size-4 text-teal-400" />
            <h2 className="text-sm font-semibold">Director de Guion, Cámaras y Escenas (Wan2.2 Studio)</h2>
          </div>
          <span className="text-[11px] text-muted-foreground">
            Continuidad visual + Plan de planos + Manifiesto Wan2.2
          </span>
        </div>

        <textarea
          value={topic}
          onChange={e => setTopic(e.target.value)}
          rows={3}
          placeholder="Describe la idea, historia, mezcla DJ, lanzamiento o escena cinematográfica que quieres dirigir..."
          className="w-full rounded-lg border bg-background px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-700/60"
        />

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <div>
            <label className="text-[11px] text-muted-foreground block mb-1">Plataforma</label>
            <Select value={platform} onValueChange={v => { if (v) setPlatform(v) }}>
              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="tiktok">TikTok (9:16)</SelectItem>
                <SelectItem value="reels">Reels (9:16)</SelectItem>
                <SelectItem value="shorts">Shorts (9:16)</SelectItem>
                <SelectItem value="instagram">Instagram (4:5)</SelectItem>
                <SelectItem value="facebook">Facebook (4:5)</SelectItem>
                <SelectItem value="youtube">YouTube (16:9)</SelectItem>
                <SelectItem value="cinema">Cine (21:9)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div>
            <label className="text-[11px] text-muted-foreground block mb-1">Modo Wan2.2</label>
            <Select value={mode} onValueChange={v => { if (v) setMode(v) }}>
              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="i2v">I2V (Imagen → Vídeo)</SelectItem>
                <SelectItem value="t2v">T2V (Texto → Vídeo)</SelectItem>
                <SelectItem value="s2v">S2V (Voz/Audio → Vídeo)</SelectItem>
                <SelectItem value="animate">Animate (Pose / Sujeto)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div>
            <label className="text-[11px] text-muted-foreground block mb-1">Estilo</label>
            <Select value={style} onValueChange={v => { if (v) setStyle(v) }}>
              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="high-retention-viral">Viral Alta Retención</SelectItem>
                <SelectItem value="cinematic-youtube">Cinematográfico YouTube</SelectItem>
                <SelectItem value="anamorphic-cinema">Cine Anamórfico</SelectItem>
                <SelectItem value="editorial-film">Editorial / Moda</SelectItem>
                <SelectItem value="photorealistic">Fotorrealista</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div>
            <label className="text-[11px] text-muted-foreground block mb-1">Idioma guion</label>
            <Select value={language} onValueChange={v => { if (v === 'es' || v === 'en') setLanguage(v) }}>
              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="es">Español</SelectItem>
                <SelectItem value="en">English</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div>
            <label className="text-[11px] text-muted-foreground block mb-1">Escenas: {sceneCount}</label>
            <input
              type="range"
              min={1}
              max={8}
              value={sceneCount}
              onChange={e => setSceneCount(Number(e.target.value))}
              className="w-full accent-teal-500 mt-1.5"
            />
          </div>

          <div>
            <label className="text-[11px] text-muted-foreground block mb-1">Duración: {durationSec}s</label>
            <input
              type="range"
              min={6}
              max={90}
              step={2}
              value={durationSec}
              onChange={e => setDurationSec(Number(e.target.value))}
              className="w-full accent-teal-500 mt-1.5"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-3">
            <Select value={selectedModel} onValueChange={v => { if (v) setSelectedModel(v) }}>
              <SelectTrigger className="h-8 w-52 text-xs">
                <SelectValue placeholder="Modelo LLM director" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">Auto (Router LLM)</SelectItem>
                {models.map(m => (
                  <SelectItem key={`${m.platform}:${m.modelId}`} value={m.modelId}>
                    {m.displayName || m.modelId}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <label className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
              <input
                type="checkbox"
                checked={generateImages}
                onChange={e => setGenerateImages(e.target.checked)}
                className="rounded accent-teal-500"
              />
              Generar storyboard de imágenes por escena
            </label>
          </div>

          <Button
            onClick={handleGenerate}
            disabled={loading || !topic.trim()}
            className="bg-teal-700 hover:bg-teal-600 text-white gap-1.5"
          >
            <Sparkles className="size-3.5" />
            {loading ? 'Dirigiendo escenas…' : 'Dirigir Producción'}
          </Button>
        </div>

        {error && (
          <div className="rounded-lg border border-red-500/40 bg-red-950/30 px-3 py-2 text-xs text-red-300">
            {error}
          </div>
        )}
      </div>

      {plan && (
        <div className="space-y-4">
          <div className="rounded-xl border bg-card p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">{plan.title}</h3>
                <p className="text-xs text-muted-foreground">{plan.hookSummary}</p>
              </div>
              <div className="flex items-center gap-2 text-[11px]">
                <span className="px-2 py-0.5 rounded bg-teal-950/80 text-teal-300 border border-teal-700/40">
                  {plan.platform} · {plan.aspectRatio} · {plan.totalDurationSec}s
                </span>
                <span className="px-2 py-0.5 rounded bg-muted text-muted-foreground">
                  {plan.directedBy === 'llm' ? `LLM: ${plan.modelUsed}` : 'Respaldo técnico'}
                </span>
              </div>
            </div>

            <div className="rounded-lg bg-background/70 border p-3 text-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-medium text-teal-300 flex items-center gap-1.5">
                  <Eye className="size-3.5" /> Ancla Visual de Continuidad
                </span>
                <div className="flex items-center gap-3">
                  {onSendToVideoStudio && (
                    <button
                      onClick={() => {
                        const mappedRatio: "16:9" | "9:16" | "1:1" =
                          plan.aspectRatio === "9:16"
                            ? "9:16"
                            : plan.aspectRatio === "1:1" || plan.aspectRatio === "4:5"
                              ? "1:1"
                              : "16:9"
                        const sceneScript = plan.scenes
                          .map(s => s.narration)
                          .filter(Boolean)
                          .join("\n\n")
                        const imgs = plan.scenes
                          .map(s => s.imageUrl)
                          .filter((u): u is string => Boolean(u))
                        onSendToVideoStudio({
                          title: plan.title,
                          script: sceneScript || plan.fullScript,
                          aspectRatio: mappedRatio,
                          images: imgs.length > 0 ? imgs : undefined,
                        })
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-300 hover:text-teal-200"
                    >
                      <Film className="size-3" />
                      Enviar a Video Studio
                    </button>
                  )}
                  <button
                    onClick={() => copyText('manifest', JSON.stringify(plan.wanExportManifest, null, 2))}
                    className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                  >
                    {copiedKey === 'manifest' ? <Check className="size-3 text-teal-400" /> : <Copy className="size-3" />}
                    Copiar JSON Wan2.2
                  </button>
                </div>
              </div>
              <p className="text-muted-foreground">{plan.visualAnchor}</p>
            </div>

            <div className="rounded-lg bg-background/70 border p-3 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-medium flex items-center gap-1.5">
                  <Film className="size-3.5 text-teal-400" /> Libreto Completo
                </span>
                <button
                  onClick={() => copyText('script', plan.fullScript)}
                  className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                >
                  {copiedKey === 'script' ? <Check className="size-3 text-teal-400" /> : <Copy className="size-3" />}
                  Copiar libreto
                </button>
              </div>
              <pre className="whitespace-pre-wrap font-sans text-foreground/90 leading-relaxed">{plan.fullScript}</pre>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {plan.scenes.map(sc => (
              <div key={sc.sceneNumber} className="rounded-xl border bg-card p-3.5 space-y-2.5 text-xs">
                <div className="flex items-center justify-between border-b border-border/60 pb-2">
                  <span className="font-semibold text-teal-300">
                    Escena {sc.sceneNumber} · {sc.beat.toUpperCase()} ({sc.durationSec}s)
                  </span>
                  <span className="px-2 py-0.5 rounded bg-muted text-[10px] font-mono">{sc.onScreenText}</span>
                </div>

                {sc.imageUrl && (
                  <div className="rounded-lg overflow-hidden border bg-background">
                    <img src={sc.imageUrl} alt={`Storyboard escena ${sc.sceneNumber}`} className="w-full max-h-64 object-cover" />
                    {sc.routedVia && (
                      <div className="px-2 py-1 text-[10px] text-muted-foreground bg-muted/40">
                        Storyboard vía {sc.routedVia}
                      </div>
                    )}
                  </div>
                )}

                <p className="text-foreground/95 leading-relaxed"><strong className="text-muted-foreground">Locución:</strong> {sc.narration}</p>
                <p className="text-muted-foreground"><strong className="text-foreground/80">Plano:</strong> {sc.cameraShot}</p>
                <p className="text-muted-foreground"><strong className="text-foreground/80">Cámara:</strong> {sc.cameraMovement}</p>
                <p className="text-muted-foreground"><strong className="text-foreground/80">Luz:</strong> {sc.lighting}</p>

                <div className="rounded bg-background/80 border p-2 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-semibold uppercase text-teal-300">Image & Motion Prompts</span>
                    <button
                      onClick={() =>
                        copyText(`sc-${sc.sceneNumber}`, `IMAGE: ${sc.imagePrompt}\nMOTION: ${sc.motionPrompt}\nNEG: ${sc.negativePrompt}`)
                      }
                      className="inline-flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground"
                    >
                      {copiedKey === `sc-${sc.sceneNumber}` ? <Check className="size-3 text-teal-400" /> : <Copy className="size-3" />}
                      Copiar prompts
                    </button>
                  </div>
                  <p className="font-mono text-[11px] text-foreground/85 break-words">{sc.imagePrompt}</p>
                  <p className="font-mono text-[11px] text-teal-200/80 break-words">{sc.motionPrompt}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
