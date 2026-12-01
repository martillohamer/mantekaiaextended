import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

interface ModelHealthEntry {
  platform: string;
  modelId: string;
  samples: number;
  successes: number;
  failures: number;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  avgLatencyMs: number;
  lastLatencyMs: number;
  lastErrorCategory?: "rate_limit" | "timeout" | "server_error" | "other";
  lastErrorMessage?: string;
  lastStep?: string;
  lastUpdatedAt: number;
  cooldownUntil: number;
  penaltyScore: number;
}

interface HealthResponse {
  realHealth: ModelHealthEntry[];
}

interface PipelineStepResult {
  step: number;
  type: "stt" | "llm" | "tts" | "image" | "search";
  status: "ok" | "error";
  latencyMs: number;
  output?: Record<string, unknown>;
  error?: string;
}

interface PipelineRunResponse {
  status: "ok" | "partial_error" | "error";
  pipelineId?: string;
  totalLatencyMs: number;
  results: PipelineStepResult[];
}

interface PipelinePreset {
  id: string;
  title: string;
  description: string;
  requiresAudio?: boolean;
  supportsSearch?: boolean;
  steps: string[];
  placeholder: string;
}

const PIPELINE_PRESETS: PipelinePreset[] = [
  {
    id: "search-and-synthesize",
    title: "Búsqueda Web + Síntesis IA",
    description: "Consulta SearXNG en tiempo real y sintetiza las fuentes encontradas con un LLM.",
    supportsSearch: true,
    steps: ["search", "llm"],
    placeholder: "Ej. Últimos avances en modelos LLM open source y cuantización local",
  },
  {
    id: "search-voice-brief",
    title: "Búsqueda Web + Resumen + Voz",
    description: "Busca en SearXNG, redacta un boletín breve y lo convierte a audio hablado (TTS).",
    supportsSearch: true,
    steps: ["search", "llm", "tts"],
    placeholder: "Ej. Resumen tecnológico de hoy sobre Linux y Docker",
  },
  {
    id: "prompt-to-visual-brief",
    title: "Concepto + Generación Visual",
    description: "Expande una idea con un LLM y genera automáticamente una imagen acorde.",
    steps: ["llm", "image"],
    placeholder: "Ej. Estudio minimalista nocturno con sintetizadores analógicos y luz ámbar",
  },
  {
    id: "voice-to-reply",
    title: "Voz → Pensamiento → Voz",
    description: "Transcribe tu nota de voz (STT), genera una respuesta inteligente (LLM) y la locuta (TTS).",
    requiresAudio: true,
    steps: ["stt", "llm", "tts"],
    placeholder: "Graba con el micrófono o escribe texto de prueba...",
  },
  {
    id: "voice-brief",
    title: "Briefing Multimodal Completo",
    description: "De nota de voz a guion, locución de audio e ilustración visual en una sola cadena.",
    requiresAudio: true,
    steps: ["stt", "llm", "tts", "image"],
    placeholder: "Graba una idea por voz para generar guion, audio e imagen...",
  },
];

const STEP_LABELS: Record<string, string> = {
  search: "SearXNG Web",
  stt: "Transcripción STT",
  llm: "Síntesis LLM",
  tts: "Locución TTS",
  image: "Imagen IA",
};

const ERROR_CATEGORY_LABELS: Record<string, string> = {
  rate_limit: "Cuota / 429",
  timeout: "Timeout",
  server_error: "Error Servidor 5xx",
  other: "Otro error",
};

export default function CommandCenterPage() {
  const [selectedId, setSelectedId] = useState<string>(PIPELINE_PRESETS[0].id);
  const [queryText, setQueryText] = useState<string>(
    "Últimos lanzamientos de modelos open source de inteligencia artificial"
  );
  const [maxResults, setMaxResults] = useState<number>(6);
  const [timeRange, setTimeRange] = useState<string>("");
  const [continueOnError, setContinueOnError] = useState<boolean>(true);
  const [audioBase64, setAudioBase64] = useState<string>("");
  const [audioMimeType, setAudioMimeType] = useState<string>("audio/webm");
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [micError, setMicError] = useState<string>("");
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  const activePreset = PIPELINE_PRESETS.find((p) => p.id === selectedId) ?? PIPELINE_PRESETS[0];

  const healthQuery = useQuery<HealthResponse>({
    queryKey: ["command-center-health"],
    queryFn: () => apiFetch<HealthResponse>("/api/health"),
    refetchInterval: 5000,
  });

  const runMutation = useMutation<PipelineRunResponse, Error, void>({
    mutationFn: async () => {
      const input: Record<string, unknown> = {};
      if (activePreset.supportsSearch) {
        input.query = queryText.trim();
        input.maxResults = maxResults;
        if (timeRange) input.timeRange = timeRange;
      } else if (activePreset.requiresAudio) {
        if (audioBase64) {
          input.audioBase64 = audioBase64;
          input.mimeType = audioMimeType;
        } else {
          input.text = queryText.trim();
        }
      } else {
        input.prompt = queryText.trim();
        input.text = queryText.trim();
      }

      return apiFetch<PipelineRunResponse>("/v1/pipelines/run", {
        method: "POST",
        body: JSON.stringify({
          pipelineId: activePreset.id,
          continueOnError,
          input,
        }),
      });
    },
    onSuccess: () => {
      healthQuery.refetch();
    },
  });

  useEffect(() => {
    return () => {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  async function toggleRecording() {
    setMicError("");
    if (isRecording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "audio/ogg";
      const recorder = new MediaRecorder(stream, { mimeType });
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        const reader = new FileReader();
        reader.onloadend = () => {
          const result = String(reader.result || "");
          const base64 = result.includes(",") ? result.split(",")[1] : result;
          setAudioBase64(base64);
          setAudioMimeType(mimeType);
        };
        reader.readAsDataURL(blob);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch (err) {
      setMicError(err instanceof Error ? err.message : "No se pudo acceder al micrófono.");
    }
  }

  const now = Date.now();
  const realHealthList = healthQuery.data?.realHealth ?? [];
  const activeCooldowns = realHealthList.filter((m) => m.cooldownUntil > now).length;

  return (
    <div className="space-y-8">
      <PageHeader
        title="Command Center · Pipelines & Salud Real"
        description="Orquestación multimodal encadenada con búsqueda privada SearXNG y telemetría de enrutamiento en tiempo real."
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-muted-foreground uppercase tracking-wider">
              Pipelines Disponibles
            </h2>
            <Badge variant="outline">{PIPELINE_PRESETS.length} flujos</Badge>
          </div>

          <div className="space-y-2.5">
            {PIPELINE_PRESETS.map((preset) => {
              const isSelected = preset.id === activePreset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(preset.id);
                    runMutation.reset();
                  }}
                  className={`w-full text-left rounded-lg border p-3.5 transition-all ${
                    isSelected
                      ? "border-foreground bg-muted/60 shadow-sm"
                      : "border-border hover:border-foreground/40 bg-card"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-sm">{preset.title}</span>
                    <code className="text-[11px] text-muted-foreground">{preset.id}</code>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    {preset.description}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
                    {preset.steps.map((step, idx) => (
                      <span key={`${preset.id}-${idx}`} className="inline-flex items-center gap-1">
                        <Badge variant={isSelected ? "default" : "secondary"} className="text-[11px]">
                          {STEP_LABELS[step] ?? step}
                        </Badge>
                        {idx < preset.steps.length - 1 && (
                          <span className="text-muted-foreground text-xs">→</span>
                        )}
                      </span>
                    ))}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-7 space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">{activePreset.title}</CardTitle>
                  <CardDescription className="text-xs mt-0.5">
                    Salida encadenada automáticamente entre etapas
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Label htmlFor="continue-on-error" className="text-xs text-muted-foreground cursor-pointer">
                    Tolerar fallos parciales
                  </Label>
                  <Switch
                    id="continue-on-error"
                    checked={continueOnError}
                    onCheckedChange={setContinueOnError}
                  />
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {activePreset.requiresAudio && (
                <div className="rounded-md border border-dashed p-3 bg-muted/30 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium">Entrada de audio (STT)</span>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant={isRecording ? "destructive" : "secondary"}
                        onClick={toggleRecording}
                      >
                        {isRecording ? "Detener grabación" : "Grabar micrófono"}
                      </Button>
                      {audioBase64 && (
                        <Button type="button" size="sm" variant="ghost" onClick={() => setAudioBase64("")}>
                          Limpiar audio
                        </Button>
                      )}
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {audioBase64
                      ? `Audio listo (${Math.round((audioBase64.length * 3) / 4 / 1024)} KB, ${audioMimeType}).`
                      : "Graba con tu micrófono para probar transcripción real o escribe abajo como respaldo."}
                  </p>
                  {micError && <p className="text-xs text-destructive">{micError}</p>}
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="pipeline-query" className="text-xs">
                  {activePreset.supportsSearch ? "Consulta de búsqueda SearXNG" : "Prompt / Instrucción"}
                </Label>
                <Textarea
                  id="pipeline-query"
                  rows={3}
                  value={queryText}
                  onChange={(e) => setQueryText(e.target.value)}
                  placeholder={activePreset.placeholder}
                />
              </div>

              {activePreset.supportsSearch && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="max-results" className="text-xs">
                      Máx. fuentes SearXNG
                    </Label>
                    <Input
                      id="max-results"
                      type="number"
                      min={1}
                      max={15}
                      value={maxResults}
                      onChange={(e) => setMaxResults(Number(e.target.value) || 6)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="time-range" className="text-xs">
                      Ventana temporal
                    </Label>
                    <select
                      id="time-range"
                      value={timeRange}
                      onChange={(e) => setTimeRange(e.target.value)}
                      className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                      <option value="">Cualquier fecha</option>
                      <option value="day">Último día</option>
                      <option value="week">Última semana</option>
                      <option value="month">Último mes</option>
                      <option value="year">Último año</option>
                    </select>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between pt-1">
                <span className="text-xs text-muted-foreground">
                  Endpoint: <code>POST /v1/pipelines/run</code>
                </span>
                <Button
                  type="button"
                  disabled={runMutation.isPending || (!queryText.trim() && !audioBase64)}
                  onClick={() => runMutation.mutate()}
                >
                  {runMutation.isPending ? "Ejecutando cadena..." : "Ejecutar Pipeline"}
                </Button>
              </div>
            </CardContent>
          </Card>

          {runMutation.isError && (
            <Card className="border-destructive">
              <CardContent className="pt-4">
                <p className="text-sm text-destructive font-medium">Error al ejecutar el pipeline</p>
                <p className="text-xs text-muted-foreground mt-1">{runMutation.error.message}</p>
              </CardContent>
            </Card>
          )}

          {runMutation.data && (
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base">Resultado de la Ejecución</CardTitle>
                  <div className="flex items-center gap-2">
                    <Badge
                      variant={
                        runMutation.data.status === "ok"
                          ? "default"
                          : runMutation.data.status === "partial_error"
                            ? "secondary"
                            : "destructive"
                      }
                    >
                      {runMutation.data.status}
                    </Badge>
                    <Badge variant="outline">{runMutation.data.totalLatencyMs} ms</Badge>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {runMutation.data.results.map((stepRes) => {
                  const out = stepRes.output ?? {};
                  const routedPlatform = typeof out.routedPlatform === "string" ? out.routedPlatform : undefined;
                  const routedModel = typeof out.routedModel === "string" ? out.routedModel : undefined;
                  const hits = Array.isArray(out.results)
                    ? (out.results as Array<{ title: string; url: string; snippet: string; engine: string }>)
                    : undefined;
                  const textOut = typeof out.text === "string" ? out.text : undefined;
                  const audioOut = typeof out.audioBase64 === "string" ? out.audioBase64 : undefined;
                  const audioOutMime = typeof out.mimeType === "string" ? out.mimeType : "audio/mpeg";
                  const imageOut = typeof out.imageBase64 === "string" ? out.imageBase64 : undefined;
                  const imageUrlOut = typeof out.imageUrl === "string" ? out.imageUrl : undefined;

                  return (
                    <div key={stepRes.step} className="rounded-lg border p-3.5 space-y-2.5 bg-muted/20">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Badge variant="outline">Paso {stepRes.step}</Badge>
                          <span className="font-medium text-sm">
                            {STEP_LABELS[stepRes.type] ?? stepRes.type}
                          </span>
                          {routedPlatform && (
                            <code className="text-xs text-muted-foreground">
                              {routedPlatform}
                              {routedModel ? ` / ${routedModel}` : ""}
                            </code>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-muted-foreground">{stepRes.latencyMs} ms</span>
                          <Badge variant={stepRes.status === "ok" ? "secondary" : "destructive"}>
                            {stepRes.status}
                          </Badge>
                        </div>
                      </div>

                      {stepRes.error && (
                        <p className="text-xs text-destructive bg-destructive/10 rounded p-2">
                          {stepRes.error}
                        </p>
                      )}

                      {hits && hits.length > 0 && (
                        <div className="space-y-1.5">
                          <p className="text-xs font-medium text-muted-foreground">
                            Fuentes recuperadas ({hits.length}):
                          </p>
                          <div className="grid grid-cols-1 gap-1.5 max-h-52 overflow-y-auto pr-1">
                            {hits.map((hit, i) => (
                              <a
                                key={`${hit.url}-${i}`}
                                href={hit.url}
                                target="_blank"
                                rel="noreferrer"
                                className="block rounded border bg-background p-2 hover:border-foreground/50 transition-colors"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-medium line-clamp-1">{hit.title}</span>
                                  <Badge variant="outline" className="text-[10px] shrink-0">
                                    {hit.engine}
                                  </Badge>
                                </div>
                                {hit.snippet && (
                                  <p className="text-[11px] text-muted-foreground line-clamp-2 mt-0.5">
                                    {hit.snippet}
                                  </p>
                                )}
                              </a>
                            ))}
                          </div>
                        </div>
                      )}

                      {textOut && stepRes.type !== "search" && (
                        <div className="rounded-md bg-background border p-3 text-sm whitespace-pre-wrap leading-relaxed">
                          {textOut}
                        </div>
                      )}

                      {audioOut && (
                        <audio controls className="w-full h-9" src={`data:${audioOutMime};base64,${audioOut}`} />
                      )}

                      {(imageOut || imageUrlOut) && (
                        <img
                          src={imageUrlOut ?? `data:image/png;base64,${imageOut}`}
                          alt="Resultado visual"
                          className="rounded-md border max-h-80 object-contain"
                        />
                      )}
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Telemetría de Salud Real y Penalizaciones</CardTitle>
              <CardDescription className="text-xs mt-0.5">
                Monitor dinámico por modelo (refresco cada 5s). Penaliza fallos 429/5xx/timeout y se recupera con éxitos reales.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              {activeCooldowns > 0 && (
                <Badge variant="destructive">{activeCooldowns} en cooldown</Badge>
              )}
              <Badge variant="outline">{realHealthList.length} modelos observados</Badge>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => healthQuery.refetch()}
                disabled={healthQuery.isFetching}
              >
                {healthQuery.isFetching ? "Actualizando..." : "Refrescar"}
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {realHealthList.length === 0 ? (
            <div className="text-center py-8 text-sm text-muted-foreground border border-dashed rounded-lg">
              Aún no hay telemetría registrada en esta sesión. Ejecuta un pipeline para ver métricas en vivo.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Plataforma / Modelo</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead className="text-right">Éxitos / Fallos</TableHead>
                    <TableHead className="text-right">Latencia Media</TableHead>
                    <TableHead className="text-right">Penalización</TableHead>
                    <TableHead>Último Diagnóstico</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {realHealthList.map((entry) => {
                    const inCooldown = entry.cooldownUntil > now;
                    const cooldownSec = inCooldown ? Math.ceil((entry.cooldownUntil - now) / 1000) : 0;

                    return (
                      <TableRow key={`${entry.platform}::${entry.modelId}`}>
                        <TableCell>
                          <div className="font-medium text-sm">{entry.modelId}</div>
                          <div className="text-xs text-muted-foreground">{entry.platform}</div>
                        </TableCell>
                        <TableCell>
                          {inCooldown ? (
                            <Badge variant="destructive">Cooldown ({cooldownSec}s)</Badge>
                          ) : entry.penaltyScore > 0 ? (
                            <Badge variant="secondary">Degradado</Badge>
                          ) : (
                            <Badge variant="default">Óptimo</Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          <span className="text-emerald-600 dark:text-emerald-400">{entry.successes}</span>
                          {" / "}
                          <span className={entry.failures > 0 ? "text-destructive" : ""}>{entry.failures}</span>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">{entry.avgLatencyMs} ms</TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          {entry.penaltyScore > 0 ? `-${entry.penaltyScore}` : "0"}
                        </TableCell>
                        <TableCell className="text-xs max-w-xs">
                          {entry.lastErrorCategory && entry.consecutiveFailures > 0 ? (
                            <div>
                              <span className="font-medium text-destructive">
                                {ERROR_CATEGORY_LABELS[entry.lastErrorCategory] ?? entry.lastErrorCategory}
                              </span>
                              {entry.lastErrorMessage && (
                                <p className="text-muted-foreground truncate" title={entry.lastErrorMessage}>
                                  {entry.lastErrorMessage}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="text-muted-foreground">
                              Operativo{entry.lastStep ? ` (${entry.lastStep})` : ""}
                            </span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
