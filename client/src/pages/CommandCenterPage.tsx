import { RaceTelemetryCard } from "../components/RaceTelemetryCard";
import { DoomsdayTelemetryPanel, type TtftGuardView, type StreamWatchdogView, type FlightRecorderStatsView } from "../components/DoomsdayTelemetryPanel";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Cpu, Workflow, Clock } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type RoutingProfile = "auto" | "fast" | "reasoning" | "cheap";
type WebhookTargetType = "generic" | "discord" | "telegram" | "n8n";

interface PipelineScheduleRecord {
  id: string;
  name: string;
  pipelineId: string;
  routingProfile: RoutingProfile;
  input: Record<string, unknown>;
  intervalMinutes: number;
  cronExpr?: string;
  webhookUrl?: string;
  webhookType: WebhookTargetType;
  outputFormat?: "summary" | "voice_script" | "draft";
  onlyNotifyOnChange?: boolean;
  saveQuota?: boolean;
  webhookSecret?: string;
  telegramChatId?: string;
  enabled: boolean;
  lastRunAt?: number;
  nextRunAt: number;
  lastStatus?: "ok" | "partial_error" | "error";
  lastError?: string;
  runCount: number;
  createdAt: number;
}

type StepType = "search" | "stt" | "llm" | "tts" | "image";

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
  ttftGuard?: TtftGuardView;
  streamWatchdog?: StreamWatchdogView;
  flightRecorder?: FlightRecorderStatsView;
  quota?: Record<string, unknown> | null;
}

interface CacheStatsResponse {
  entries: number;
  maxEntries: number;
  hits: number;
  misses: number;
  evictions: number;
  hitRate: number;
  byNamespace: {
    search: number;
    llm: number;
  };
}

interface CustomPipelineRecord {
  id: string;
  title: string;
  description: string;
  steps: Array<{
    type: StepType;
    inputKey?: string;
    outputKey: string;
  }>;
  defaultProfile: RoutingProfile;
  createdAt: number;
}

interface PipelinesCatalogResponse {
  pipelines: string[];
  customPipelines: CustomPipelineRecord[];
}

interface PipelineRunHistorySummary {
  id: string;
  pipelineId: string;
  sessionId?: string;
  routingProfile: RoutingProfile;
  status: "ok" | "partial_error" | "error";
  totalLatencyMs: number;
  inputSummary: string;
  stepCount: number;
  createdAt: number;
}

interface PipelineRunHistoryDetail extends PipelineRunHistorySummary {
  input: Record<string, unknown>;
  results: Array<{
    step: string;
    outputKey?: string;
    status: "ok" | "error";
    model?: string;
    provider?: string;
    latencyMs: number;
    cached?: boolean;
    output?: Record<string, unknown>;
    error?: string;
  }>;
}

interface PipelineStepItem {
  stepIndex: number;
  step: string;
  outputKey?: string;
  status: "running" | "ok" | "error";
  model?: string;
  provider?: string;
  latencyMs: number;
  cached?: boolean;
  output?: Record<string, unknown>;
  error?: string;
}

interface PipelineRunState {
  runId?: string;
  status: "running" | "ok" | "partial_error" | "error";
  pipelineId?: string;
  sessionId?: string;
  sessionMessageCount?: number;
  routingProfile: RoutingProfile;
  totalLatencyMs: number;
  results: PipelineStepItem[];
}

interface PipelinePreset {
  id: string;
  title: string;
  description: string;
  requiresAudio?: boolean;
  supportsSearch?: boolean;
  isCustom?: boolean;
  defaultProfile?: RoutingProfile;
  steps: string[];
  placeholder: string;
}

const ROUTING_PROFILE_OPTIONS: Array<{
  id: RoutingProfile;
  label: string;
  hint: string;
}> = [
  { id: "auto", label: "Auto", hint: "Equilibrio inteligente + salud real" },
  { id: "fast", label: "Rápido", hint: "Menor latencia (Flash / Mini / Groq / Cerebras)" },
  { id: "reasoning", label: "Razonamiento", hint: "Análisis profundo (R1 / Pro / Sonnet / 70B+)" },
  { id: "cheap", label: "Económico", hint: "Prioriza cuotas gratuitas y coste cero" },
];

const BUILTIN_PIPELINE_PRESETS: PipelinePreset[] = [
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

const BUILDER_STEP_TYPES: StepType[] = ["search", "stt", "llm", "tts", "image"];

const ERROR_CATEGORY_LABELS: Record<string, string> = {
  rate_limit: "Cuota / 429",
  timeout: "Timeout",
  server_error: "Error Servidor 5xx",
  other: "Otro error",
};

function extractLlmText(out: Record<string, unknown>): string | undefined {
  if (typeof out.text === "string" && out.text.trim()) return out.text;
  if (Array.isArray(out.choices) && out.choices.length > 0) {
    const first = out.choices[0] as Record<string, unknown>;
    const msg = first?.message as Record<string, unknown> | undefined;
    if (typeof msg?.content === "string" && msg.content.trim()) {
      return msg.content;
    }
  }
  return undefined;
}

function makeSessionId(): string {
  return `ses_${Math.random().toString(36).slice(2, 10)}`;
}

function triggerBlobDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export default function CommandCenterPage() {
  const [selectedId, setSelectedId] = useState<string>(BUILTIN_PIPELINE_PRESETS[0].id);
  const [routingProfile, setRoutingProfile] = useState<RoutingProfile>("auto");
  const [sessionId, setSessionId] = useState<string>(() => makeSessionId());
  const [useSessionMemory, setUseSessionMemory] = useState<boolean>(true);
  const [sessionMessagesCount, setSessionMessagesCount] = useState<number>(0);
  const [useCache, setUseCache] = useState<boolean>(true);

  const [builderOpen, setBuilderOpen] = useState<boolean>(false);
  const [customTitle, setCustomTitle] = useState<string>("");
  const [customDescription, setCustomDescription] = useState<string>("");
  const [customProfile, setCustomProfile] = useState<RoutingProfile>("auto");
  const [customSteps, setCustomSteps] = useState<StepType[]>(["search", "llm"]);
  const [builderError, setBuilderError] = useState<string>("");
  const [savingCustom, setSavingCustom] = useState<boolean>(false);

  const [scheduleFormOpen, setScheduleFormOpen] = useState<boolean>(false);
  const [schedName, setSchedName] = useState<string>("");
  const [schedPipelineId, setSchedPipelineId] = useState<string>("search-and-synthesize");
  const [schedProfile, setSchedProfile] = useState<RoutingProfile>("auto");
  const [schedQuery, setSchedQuery] = useState<string>("");
  const [schedInterval, setSchedInterval] = useState<number>(60);
  const [schedCronExpr, setSchedCronExpr] = useState<string>("");
  const [schedOutputFormat, setSchedOutputFormat] = useState<"summary" | "voice_script" | "draft">("summary");
  const [schedOnlyNotifyOnChange, setSchedOnlyNotifyOnChange] = useState<boolean>(false);
  const [schedSaveQuota, setSchedSaveQuota] = useState<boolean>(false);
  const [schedWebhookType, setSchedWebhookType] = useState<WebhookTargetType>("discord");
  const [schedWebhookUrl, setSchedWebhookUrl] = useState<string>("");
  const [schedWebhookSecret, setSchedWebhookSecret] = useState<string>("");
  const [schedTelegramChatId, setSchedTelegramChatId] = useState<string>("");
  const [schedMsg, setSchedMsg] = useState<string>("");
  const [savingSchedule, setSavingSchedule] = useState<boolean>(false);
  const [runningScheduleId, setRunningScheduleId] = useState<string>("");

  const [historySearch, setHistorySearch] = useState<string>("");
  const [historyPipelineFilter, setHistoryPipelineFilter] = useState<string>("all");
  const [historyStatusFilter, setHistoryStatusFilter] = useState<string>("all");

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

  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [runError, setRunError] = useState<string>("");
  const [runState, setRunState] = useState<PipelineRunState | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  const catalogQuery = useQuery<PipelinesCatalogResponse>({
    queryKey: ["command-center-pipelines"],
    queryFn: () => apiFetch<PipelinesCatalogResponse>("/v1/pipelines"),
  });

  const historyQuery = useQuery<{ runs: PipelineRunHistorySummary[] }>({
    queryKey: ["command-center-history", historyPipelineFilter, historyStatusFilter, historySearch],
    queryFn: () => {
      const params = new URLSearchParams();
      if (historyPipelineFilter !== "all") params.set("pipelineId", historyPipelineFilter);
      if (historyStatusFilter !== "all") params.set("status", historyStatusFilter);
      if (historySearch.trim()) params.set("q", historySearch.trim());
      params.set("limit", "25");
      return apiFetch<{ runs: PipelineRunHistorySummary[] }>(
        `/v1/pipelines/history?${params.toString()}`
      );
    },
  });

  const schedulesQuery = useQuery<{ schedules: PipelineScheduleRecord[] }>({
    queryKey: ["command-center-schedules"],
    queryFn: () => apiFetch<{ schedules: PipelineScheduleRecord[] }>("/v1/pipelines/schedules"),
    refetchInterval: 15000,
  });

  const healthQuery = useQuery<HealthResponse>({
    queryKey: ["command-center-health"],
    queryFn: () => apiFetch<HealthResponse>("/api/health"),
    refetchInterval: 5000,
  });

  const cacheQuery = useQuery<CacheStatsResponse>({
    queryKey: ["command-center-cache"],
    queryFn: () => apiFetch<CacheStatsResponse>("/v1/cache/stats"),
    refetchInterval: 5000,
  });

  const customPresets: PipelinePreset[] = (catalogQuery.data?.customPipelines ?? []).map((cp) => {
    const stepTypes = cp.steps.map((s) => s.type);
    return {
      id: cp.id,
      title: cp.title,
      description: cp.description || `Flujo personalizado (${stepTypes.join(" → ")})`,
      requiresAudio: stepTypes[0] === "stt",
      supportsSearch: stepTypes[0] === "search",
      isCustom: true,
      defaultProfile: cp.defaultProfile,
      steps: stepTypes,
      placeholder:
        stepTypes[0] === "search"
          ? "Escribe la consulta para SearXNG..."
          : "Escribe el prompt o entrada inicial del flujo...",
    };
  });

  const allPresets = [...BUILTIN_PIPELINE_PRESETS, ...customPresets];
  const activePreset = allPresets.find((p) => p.id === selectedId) ?? allPresets[0];

  async function saveCustomPreset() {
    setBuilderError("");
    if (!customTitle.trim() || customSteps.length === 0) {
      setBuilderError("Indica un título y al menos una etapa.");
      return;
    }
    setSavingCustom(true);
    try {
      const builtSteps = customSteps.map((type, idx) => ({
        type,
        ...(idx > 0 ? { inputKey: `step_${idx - 1}` } : {}),
        outputKey: `step_${idx}`,
      }));

      const created = await apiFetch<{ pipeline: CustomPipelineRecord }>("/v1/pipelines/custom", {
        method: "POST",
        body: JSON.stringify({
          title: customTitle.trim(),
          description: customDescription.trim(),
          defaultProfile: customProfile,
          steps: builtSteps,
        }),
      });

      await catalogQuery.refetch();
      setSelectedId(created.pipeline.id);
      setRoutingProfile(created.pipeline.defaultProfile);
      setCustomTitle("");
      setCustomDescription("");
      setCustomSteps(["search", "llm"]);
      setBuilderOpen(false);
    } catch (err) {
      setBuilderError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingCustom(false);
    }
  }

  async function removeCustomPreset(id: string) {
    await apiFetch(`/v1/pipelines/custom/${encodeURIComponent(id)}`, { method: "DELETE" });
    await catalogQuery.refetch();
    if (selectedId === id) {
      setSelectedId(BUILTIN_PIPELINE_PRESETS[0].id);
    }
  }

  async function inspectHistoryRun(runId: string) {
    const data = await apiFetch<{ run: PipelineRunHistoryDetail }>(
      `/v1/pipelines/history/${encodeURIComponent(runId)}`
    );
    const r = data.run;
    setSelectedId(r.pipelineId);
    setRoutingProfile(r.routingProfile);
    setRunError("");
    setRunState({
      runId: r.id,
      status: r.status,
      pipelineId: r.pipelineId,
      sessionId: r.sessionId,
      routingProfile: r.routingProfile,
      totalLatencyMs: r.totalLatencyMs,
      results: r.results.map((step, idx) => ({
        stepIndex: idx,
        step: step.step,
        outputKey: step.outputKey,
        status: step.status,
        model: step.model,
        provider: step.provider,
        latencyMs: step.latencyMs,
        cached: step.cached,
        output: step.output,
        error: step.error,
      })),
    });
  }

  async function replayHistoryRun(runId: string) {
    const data = await apiFetch<{ run: PipelineRunHistoryDetail }>(
      `/v1/pipelines/history/${encodeURIComponent(runId)}`
    );
    const r = data.run;
    const restoredText =
      typeof r.input.query === "string"
        ? r.input.query
        : typeof r.input.prompt === "string"
          ? r.input.prompt
          : typeof r.input.text === "string"
            ? r.input.text
            : r.inputSummary;

    setSelectedId(r.pipelineId);
    setRoutingProfile(r.routingProfile);
    setQueryText(restoredText);
    if (typeof r.input.maxResults === "number") setMaxResults(r.input.maxResults);
    if (typeof r.input.timeRange === "string") setTimeRange(r.input.timeRange);

    await executeStreamingPipeline({
      overridePipelineId: r.pipelineId,
      overrideProfile: r.routingProfile,
      overrideQuery: restoredText,
      overrideInput: r.input,
    });
  }

  async function exportHistoryRunFile(runId: string, format: "md" | "json") {
    const token = localStorage.getItem("myllm_token");
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(
      `/v1/pipelines/history/${encodeURIComponent(runId)}/export?format=${format}`,
      { headers }
    );
    const text = await res.text();
    triggerBlobDownload(
      `${runId}.${format}`,
      text,
      format === "json" ? "application/json;charset=utf-8" : "text/markdown;charset=utf-8"
    );
  }

  async function deleteHistoryRunItem(runId: string) {
    await apiFetch(`/v1/pipelines/history/${encodeURIComponent(runId)}`, { method: "DELETE" });
    historyQuery.refetch();
  }

  async function clearAllHistoryRuns() {
    await apiFetch("/v1/pipelines/history", { method: "DELETE" });
    historyQuery.refetch();
  }

  async function createNewSchedule() {
    setSchedMsg("");
    if (!schedName.trim() || !schedQuery.trim()) {
      setSchedMsg("Indica un nombre y una consulta o prompt de entrada.");
      return;
    }
    setSavingSchedule(true);
    try {
      const targetPreset = allPresets.find((pr) => pr.id === schedPipelineId);
      const inputPayload: Record<string, unknown> = targetPreset?.supportsSearch
        ? { query: schedQuery.trim(), maxResults: 6 }
        : { prompt: schedQuery.trim(), text: schedQuery.trim() };

      await apiFetch("/v1/pipelines/schedules", {
        method: "POST",
        body: JSON.stringify({
          name: schedName.trim(),
          pipelineId: schedPipelineId,
          routingProfile: schedProfile,
          input: inputPayload,
          intervalMinutes: schedInterval,
          cronExpr: schedCronExpr.trim() || undefined,
          webhookType: schedWebhookType,
          outputFormat: schedOutputFormat,
          onlyNotifyOnChange: schedOnlyNotifyOnChange,
          saveQuota: schedSaveQuota,
          webhookUrl: schedWebhookUrl.trim() || undefined,
          webhookSecret: schedWebhookSecret.trim() || undefined,
          telegramChatId: schedTelegramChatId.trim() || undefined,
        }),
      });
      await schedulesQuery.refetch();
      setSchedName("");
      setSchedQuery("");
      setSchedCronExpr("");
      setScheduleFormOpen(false);
    } catch (err) {
      setSchedMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingSchedule(false);
    }
  }

  async function testScheduleWebhook() {
    setSchedMsg("");
    if (!schedWebhookUrl.trim()) {
      setSchedMsg("Introduce primero la URL del Webhook.");
      return;
    }
    try {
      const res = await apiFetch<{ result: { ok: boolean; statusCode: number; responseText: string } }>(
        "/v1/pipelines/schedules/test-webhook",
        {
          method: "POST",
          body: JSON.stringify({
            webhookUrl: schedWebhookUrl.trim(),
            webhookType: schedWebhookType,
            webhookSecret: schedWebhookSecret.trim() || undefined,
            telegramChatId: schedTelegramChatId.trim() || undefined,
            scheduleName: schedName.trim() || "Prueba SearXNG RePrivada 2 Plus",
            pipelineId: schedPipelineId,
          }),
        }
      );
      setSchedMsg(
        res.result.ok
          ? `Webhook verificado OK (HTTP ${res.result.statusCode}).`
          : `Webhook respondió HTTP ${res.result.statusCode}: ${res.result.responseText}`
      );
    } catch (err) {
      setSchedMsg(err instanceof Error ? err.message : String(err));
    }
  }

  async function toggleScheduleEnabled(id: string, enabled: boolean) {
    await apiFetch(`/v1/pipelines/schedules/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ enabled }),
    });
    schedulesQuery.refetch();
  }

  async function triggerScheduleNow(id: string, dryRun = false) {
    setRunningScheduleId(id);
    try {
      const res = await apiFetch<{
        dryRun?: boolean;
        previewText?: string;
        wouldSkipWebhook?: boolean;
      }>(`/v1/pipelines/schedules/${encodeURIComponent(id)}/run-now`, {
        method: "POST",
        body: dryRun ? JSON.stringify({ dryRun: true }) : undefined,
      });
      if (dryRun) {
        const diffNote = res.wouldSkipWebhook ? " · sin cambios (webhook omitido)" : " · dispararía webhook";
        const snippet = (res.previewText || "").slice(0, 240);
        setSchedMsg(`Dry-Run${diffNote}: ${snippet}`);
      } else {
        await Promise.all([schedulesQuery.refetch(), historyQuery.refetch()]);
      }
    } catch (err) {
      setSchedMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningScheduleId("");
    }
  }

  async function removeSchedule(id: string) {
    await apiFetch(`/v1/pipelines/schedules/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    schedulesQuery.refetch();
  }

  async function resetSession() {
    if (sessionId) {
      await apiFetch(`/v1/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" }).catch(() => {});
    }
    setSessionId(makeSessionId());
    setSessionMessagesCount(0);
  }

  async function exportSessionFile(format: "md" | "json") {
    const token = localStorage.getItem("myllm_token");
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(
      `/v1/sessions/${encodeURIComponent(sessionId)}/export?format=${format}`,
      { headers }
    );
    const text = await res.text();
    triggerBlobDownload(
      `${sessionId}.${format}`,
      text,
      format === "json" ? "application/json;charset=utf-8" : "text/markdown;charset=utf-8"
    );
  }

  function exportCurrentRunMarkdown() {
    if (!runState) return;
    if (runState.runId) {
      exportHistoryRunFile(runState.runId, "md");
      return;
    }
    const lines: string[] = [
      `# Ejecución Pipeline · ${activePreset.title}`,
      "",
      `- **Pipeline ID:** \`${runState.pipelineId ?? activePreset.id}\``,
      `- **Perfil de enrutamiento:** \`${runState.routingProfile}\``,
      `- **Estado:** ${runState.status}`,
      `- **Latencia total:** ${runState.totalLatencyMs} ms`,
      `- **Fecha:** ${new Date().toISOString()}`,
      "",
      "---",
      "",
    ];
    triggerBlobDownload(
      `pipeline-${activePreset.id}-${Date.now()}.md`,
      lines.join("\n"),
      "text/markdown;charset=utf-8"
    );
  }

  function exportCurrentRunJson() {
    if (!runState) return;
    if (runState.runId) {
      exportHistoryRunFile(runState.runId, "json");
      return;
    }
    triggerBlobDownload(
      `pipeline-${activePreset.id}-${Date.now()}.json`,
      JSON.stringify(runState, null, 2),
      "application/json;charset=utf-8"
    );
  }

  async function clearAllCache() {
    await apiFetch("/v1/cache/clear", { method: "POST", body: JSON.stringify({}) });
    cacheQuery.refetch();
  }

  async function executeStreamingPipeline(overrides?: {
    overridePipelineId?: string;
    overrideProfile?: RoutingProfile;
    overrideQuery?: string;
    overrideInput?: Record<string, unknown>;
  }) {
    setRunError("");
    setIsRunning(true);
    const startedAt = Date.now();
    const effectiveSessionId = useSessionMemory ? sessionId : undefined;
    const targetPipelineId = overrides?.overridePipelineId ?? activePreset.id;
    const targetProfile = overrides?.overrideProfile ?? routingProfile;
    const targetQuery = (overrides?.overrideQuery ?? queryText).trim();
    const targetPreset = allPresets.find((p) => p.id === targetPipelineId) ?? activePreset;

    const input: Record<string, unknown> = overrides?.overrideInput
      ? { ...overrides.overrideInput }
      : {};
    if (!overrides?.overrideInput) {
      if (targetPreset.supportsSearch) {
        input.query = targetQuery;
        input.maxResults = maxResults;
        if (timeRange) input.timeRange = timeRange;
      } else if (targetPreset.requiresAudio) {
        if (audioBase64) {
          input.audio = audioBase64;
          input.mimeType = audioMimeType;
        } else {
          input.text = targetQuery;
        }
      } else {
        input.prompt = targetQuery;
        input.text = targetQuery;
      }
    }

    setRunState({
      status: "running",
      pipelineId: targetPipelineId,
      sessionId: effectiveSessionId,
      routingProfile: targetProfile,
      totalLatencyMs: 0,
      results: [],
    });

    try {
      const token = localStorage.getItem("myllm_token");
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        "x-routing-profile": targetProfile,
      };
      if (token) headers.Authorization = `Bearer ${token}`;

      const response = await fetch("/v1/pipelines/run/stream", {
        method: "POST",
        headers,
        body: JSON.stringify({
          pipelineId: targetPipelineId,
          sessionId: effectiveSessionId,
          routingProfile: targetProfile,
          continueOnError,
          bypassCache: !useCache,
          input,
        }),
      });

      if (!response.ok || !response.body) {
        const errText = await response.text().catch(() => `HTTP ${response.status}`);
        throw new Error(errText || `Error HTTP ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      const handleSseBlock = (block: string) => {
        const lines = block.split("\n");
        let eventName = "message";
        const dataLines: string[] = [];
        for (const line of lines) {
          if (line.startsWith("event:")) {
            eventName = line.slice(6).trim();
          } else if (line.startsWith("data:")) {
            dataLines.push(line.slice(5).trim());
          }
        }
        if (dataLines.length === 0) return;
        const payload = JSON.parse(dataLines.join("\n"));

        if (eventName === "step_start") {
          setRunState((prev) => {
            const base: PipelineRunState = prev ?? {
              status: "running",
              pipelineId: targetPipelineId,
              sessionId: effectiveSessionId,
              routingProfile: targetProfile,
              totalLatencyMs: 0,
              results: [],
            };
            const nextResults = [...base.results];
            nextResults[payload.stepIndex] = {
              stepIndex: payload.stepIndex,
              step: payload.step,
              outputKey: payload.outputKey,
              status: "running",
              latencyMs: 0,
            };
            return {
              ...base,
              totalLatencyMs: Date.now() - startedAt,
              results: nextResults,
            };
          });
        } else if (eventName === "step_complete" || eventName === "step_error") {
          const res = payload.result as {
            step: string;
            outputKey?: string;
            status: "ok" | "error";
            model?: string;
            provider?: string;
            latencyMs: number;
            cached?: boolean;
            output?: Record<string, unknown>;
            error?: string;
          };
          setRunState((prev) => {
            const base: PipelineRunState = prev ?? {
              status: "running",
              pipelineId: targetPipelineId,
              sessionId: effectiveSessionId,
              routingProfile: targetProfile,
              totalLatencyMs: 0,
              results: [],
            };
            const nextResults = [...base.results];
            nextResults[payload.stepIndex] = {
              stepIndex: payload.stepIndex,
              step: res.step,
              outputKey: res.outputKey,
              status: res.status,
              model: res.model,
              provider: res.provider,
              latencyMs: res.latencyMs,
              cached: res.cached,
              output: res.output,
              error: res.error,
            };
            return {
              ...base,
              totalLatencyMs: Date.now() - startedAt,
              results: nextResults,
            };
          });
        } else if (eventName === "pipeline_complete") {
          const finalRes = payload.result as {
            runId?: string;
            status: "ok" | "partial_error";
            pipelineId?: string;
            sessionId?: string;
            sessionMessageCount?: number;
            routingProfile: RoutingProfile;
            results: Array<{
              step: string;
              outputKey?: string;
              status: "ok" | "error";
              model?: string;
              provider?: string;
              latencyMs: number;
              cached?: boolean;
              output?: Record<string, unknown>;
              error?: string;
            }>;
          };
          if (typeof finalRes.sessionMessageCount === "number") {
            setSessionMessagesCount(finalRes.sessionMessageCount);
          }
          setRunState({
            runId: finalRes.runId,
            status: finalRes.status,
            pipelineId: finalRes.pipelineId,
            sessionId: finalRes.sessionId,
            sessionMessageCount: finalRes.sessionMessageCount,
            routingProfile: finalRes.routingProfile ?? targetProfile,
            totalLatencyMs: Date.now() - startedAt,
            results: finalRes.results.map((r, idx) => ({
              stepIndex: idx,
              step: r.step,
              outputKey: r.outputKey,
              status: r.status,
              model: r.model,
              provider: r.provider,
              latencyMs: r.latencyMs,
              cached: r.cached,
              output: r.output,
              error: r.error,
            })),
          });
        } else if (eventName === "pipeline_error") {
          setRunError(String(payload.error || "Error durante el streaming del pipeline"));
          setRunState((prev) =>
            prev ? { ...prev, status: "error", totalLatencyMs: Date.now() - startedAt } : null
          );
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const rawBlock = buffer.slice(0, boundary).trim();
          buffer = buffer.slice(boundary + 2);
          if (rawBlock) handleSseBlock(rawBlock);
          boundary = buffer.indexOf("\n\n");
        }
      }
      if (buffer.trim()) {
        handleSseBlock(buffer.trim());
      }
    } catch (err) {
      setRunError(err instanceof Error ? err.message : String(err));
      setRunState((prev) =>
        prev ? { ...prev, status: "error", totalLatencyMs: Date.now() - startedAt } : null
      );
    } finally {
      setIsRunning(false);
      healthQuery.refetch();
      cacheQuery.refetch();
      historyQuery.refetch();
    }
  }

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
  const cacheStats = cacheQuery.data;
  const historyRuns = historyQuery.data?.runs ?? [];
  const schedulesList = schedulesQuery.data?.schedules ?? [];
  const [maxLatencyMs, setMaxLatencyMs] = useState<number>(() => {
    const saved = localStorage.getItem("manteka_cc_max_latency_ms");
    return saved ? Math.max(500, Number(saved) || 8000) : 8000;
  });
  const [budgetUsd, setBudgetUsd] = useState<string>(() => {
    return localStorage.getItem("manteka_cc_budget_usd") ?? "5.00";
  });
  useEffect(() => {
    localStorage.setItem("manteka_cc_max_latency_ms", String(maxLatencyMs));
  }, [maxLatencyMs]);
  useEffect(() => {
    localStorage.setItem("manteka_cc_budget_usd", budgetUsd);
  }, [budgetUsd]);

  return (
    <div className="space-y-8">
      <div className="rounded-xl border bg-card/80 backdrop-blur-sm p-4 sm:p-5 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">Command Center</h1>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-700/40 bg-teal-950/50 px-2.5 py-0.5 text-xs font-medium text-teal-300">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-teal-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-teal-400" />
                </span>
                SSE en vivo · {allPresets.length} flujos
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border bg-background/70 px-2.5 py-0.5 text-xs text-muted-foreground tabular-nums">
                <Workflow className="size-3 text-teal-400" />
                {schedulesList.length} tareas · {historyRuns.length} runs
              </span>
            </div>
            <p className="text-sm text-muted-foreground">
              Orquestación multimodal SSE, presets personalizados, programación/webhooks, historial en SQLite y exportación.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-background/80 px-3 py-2 text-xs shrink-0">
            <label className="flex items-center gap-1.5">
              <Clock className="size-3.5 text-teal-400" />
              <span className="text-muted-foreground">Latencia máx (ms):</span>
              <input
                type="number"
                min={500}
                step={500}
                value={maxLatencyMs}
                onChange={(e) => setMaxLatencyMs(Math.max(500, Number(e.target.value) || 8000))}
                className="w-20 rounded border bg-card px-2 py-0.5 text-foreground tabular-nums"
              />
            </label>
            <label className="flex items-center gap-1.5">
              <Cpu className="size-3.5 text-emerald-400" />
              <span className="text-muted-foreground">Presupuesto (USD):</span>
              <input
                type="text"
                value={budgetUsd}
                onChange={(e) => setBudgetUsd(e.target.value)}
                className="w-16 rounded border bg-card px-2 py-0.5 text-foreground tabular-nums"
              />
            </label>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Pipelines Disponibles
            </h2>
            <div className="flex items-center gap-2">
              <Badge variant="outline">{allPresets.length} flujos</Badge>
              <Button
                type="button"
                size="sm"
                variant={builderOpen ? "secondary" : "default"}
                className={`h-7 text-xs ${!builderOpen ? "bg-teal-700 hover:bg-teal-600 text-white" : ""}`}
                onClick={() => {
                  setBuilderOpen((v) => !v);
                  setBuilderError("");
                }}
              >
                {builderOpen ? "Cerrar constructor" : "+ Crear preset"}
              </Button>
            </div>
          </div>

          {builderOpen && (
            <Card className="border-teal-700/50 bg-card/95 shadow-sm">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Nuevo Pipeline Personalizado</CardTitle>
                <CardDescription className="text-xs">
                  Encadena etapas y guárdalas en SQLite para reutilizarlas con un clic.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="space-y-1">
                  <Label className="text-xs">Nombre del preset</Label>
                  <Input
                    value={customTitle}
                    onChange={(e) => setCustomTitle(e.target.value)}
                    placeholder="Ej. Investigación + Resumen + Ilustración"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Descripción breve</Label>
                  <Input
                    value={customDescription}
                    onChange={(e) => setCustomDescription(e.target.value)}
                    placeholder="Opcional"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Perfil LLM por defecto</Label>
                  <select
                    value={customProfile}
                    onChange={(e) => setCustomProfile(e.target.value as RoutingProfile)}
                    className="flex h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                  >
                    {ROUTING_PROFILE_OPTIONS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label} — {p.hint}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs">Secuencia de etapas ({customSteps.length})</Label>
                    <div className="flex flex-wrap gap-1">
                      {BUILDER_STEP_TYPES.map((st) => (
                        <Button
                          key={st}
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-[11px]"
                          disabled={customSteps.length >= 6}
                          onClick={() => setCustomSteps((prev) => [...prev, st])}
                        >
                          + {st.toUpperCase()}
                        </Button>
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 rounded-md border bg-background/70 p-2 min-h-[40px]">
                    {customSteps.map((st, idx) => (
                      <span key={`builder-${idx}`} className="inline-flex items-center gap-1">
                        <Badge variant="default" className="text-[11px] gap-1 bg-teal-700 text-white">
                          {STEP_LABELS[st] ?? st}
                          <button
                            type="button"
                            className="ml-1 opacity-75 hover:opacity-100"
                            onClick={() =>
                              setCustomSteps((prev) => prev.filter((_, i) => i !== idx))
                            }
                            title="Quitar etapa"
                          >
                            ×
                          </button>
                        </Badge>
                        {idx < customSteps.length - 1 && (
                          <span className="text-muted-foreground text-xs">→</span>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
                {builderError && <p className="text-xs text-rose-400">{builderError}</p>}
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={savingCustom}
                    onClick={saveCustomPreset}
                    className="bg-teal-700 hover:bg-teal-600 text-white"
                  >
                    {savingCustom ? "Guardando..." : "Guardar preset"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          <div className="space-y-2.5">
            {allPresets.map((preset) => {
              const isSelected = preset.id === activePreset.id;
              return (
                <div
                  key={preset.id}
                  onClick={() => {
                    setSelectedId(preset.id);
                    if (preset.defaultProfile) setRoutingProfile(preset.defaultProfile);
                    setRunState(null);
                    setRunError("");
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      setSelectedId(preset.id);
                    }
                  }}
                  className={`w-full text-left rounded-xl border p-3.5 transition-all cursor-pointer ${
                    isSelected
                      ? "border-teal-600/70 bg-teal-950/25 shadow-sm"
                      : "border-border hover:border-teal-700/40 bg-card/90"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-sm">{preset.title}</span>
                      {preset.isCustom && (
                        <Badge variant="outline" className="text-[10px] border-teal-700/50 text-teal-300">
                          Custom
                        </Badge>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <code className="text-[11px] text-muted-foreground">{preset.id}</code>
                      {preset.isCustom && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeCustomPreset(preset.id);
                          }}
                          className="text-xs text-muted-foreground hover:text-rose-400 px-1"
                          title="Eliminar preset personalizado"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    {preset.description}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
                    {preset.steps.map((step, idx) => (
                      <span key={`${preset.id}-${idx}`} className="inline-flex items-center gap-1">
                        <Badge
                          variant={isSelected ? "default" : "secondary"}
                          className={`text-[11px] ${isSelected ? "bg-teal-700 text-white" : ""}`}
                        >
                          {STEP_LABELS[step] ?? step}
                        </Badge>
                        {idx < preset.steps.length - 1 && (
                          <span className="text-muted-foreground text-xs">→</span>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-7 space-y-4">
          <Card className="bg-card/90 shadow-sm">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">{activePreset.title}</CardTitle>
                  <CardDescription className="text-xs mt-0.5">
                    Streaming SSE etapa por etapa con perfil dinámico, caché TTL y contexto multi-turno
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-1.5">
                    <Label htmlFor="use-cache" className="text-xs text-muted-foreground cursor-pointer">
                      Caché TTL
                    </Label>
                    <Switch id="use-cache" checked={useCache} onCheckedChange={setUseCache} />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Label htmlFor="continue-on-error" className="text-xs text-muted-foreground cursor-pointer">
                      Tolerar fallos
                    </Label>
                    <Switch
                      id="continue-on-error"
                      checked={continueOnError}
                      onCheckedChange={setContinueOnError}
                    />
                  </div>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-lg border bg-background/60 p-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Switch
                    id="use-session-memory"
                    checked={useSessionMemory}
                    onCheckedChange={setUseSessionMemory}
                  />
                  <Label htmlFor="use-session-memory" className="text-xs font-medium cursor-pointer">
                    Memoria de sesión
                  </Label>
                  {useSessionMemory && (
                    <code className="text-[11px] text-teal-300 bg-card px-1.5 py-0.5 rounded border border-teal-800/40">
                      {sessionId}
                    </code>
                  )}
                </div>
                {useSessionMemory && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="secondary" className="text-[11px]">
                      {sessionMessagesCount} msgs
                    </Badge>
                    {sessionMessagesCount > 0 && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          onClick={() => exportSessionFile("md")}
                        >
                          Sesión .MD
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          onClick={() => exportSessionFile("json")}
                        >
                          Sesión .JSON
                        </Button>
                      </>
                    )}
                    <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={resetSession}>
                      Nueva sesión
                    </Button>
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Perfil de Enrutamiento LLM</Label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {ROUTING_PROFILE_OPTIONS.map((opt) => {
                    const active = routingProfile === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setRoutingProfile(opt.id)}
                        className={`rounded-lg border px-2.5 py-2 text-left transition-all ${
                          active
                            ? "border-teal-600 bg-teal-700 text-white shadow-sm"
                            : "border-border bg-background/70 hover:border-teal-700/50"
                        }`}
                      >
                        <div className="text-xs font-semibold">{opt.label}</div>
                        <div
                          className={`text-[10px] line-clamp-1 mt-0.5 ${
                            active ? "text-teal-100/90" : "text-muted-foreground"
                          }`}
                        >
                          {opt.hint}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {activePreset.requiresAudio && (
                <div className="rounded-lg border border-dashed p-3 bg-background/50 space-y-2">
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
                  {micError && <p className="text-xs text-rose-400">{micError}</p>}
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
                  className="bg-background/80"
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
                      className="bg-background/80 tabular-nums"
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
                      className="flex h-9 w-full rounded-md border border-input bg-background/80 px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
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
                  SSE: <code className="text-teal-300">POST /v1/pipelines/run/stream</code>
                </span>
                <Button
                  type="button"
                  disabled={isRunning || (!queryText.trim() && !audioBase64)}
                  onClick={() => executeStreamingPipeline()}
                  className="bg-teal-700 hover:bg-teal-600 text-white"
                >
                  {isRunning ? "Transmitiendo etapas SSE..." : "Ejecutar en Streaming"}
                </Button>
              </div>
            </CardContent>
          </Card>

          {runError && (
            <Card className="border-rose-700/60 bg-rose-950/20">
              <CardContent className="pt-4">
                <p className="text-sm text-rose-400 font-medium">Error al ejecutar el pipeline</p>
                <p className="text-xs text-muted-foreground mt-1">{runError}</p>
              </CardContent>
            </Card>
          )}

          {runState && (
            <Card className="bg-card/90 shadow-sm">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CardTitle className="text-base">Ejecución en Tiempo Real</CardTitle>
                    <Badge variant="outline" className="uppercase text-[10px]">
                      perfil: {runState.routingProfile}
                    </Badge>
                    {runState.runId && (
                      <code className="text-[11px] text-muted-foreground">{runState.runId}</code>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {runState.status !== "running" && runState.results.length > 0 && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          onClick={exportCurrentRunMarkdown}
                        >
                          Exportar .MD
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          onClick={exportCurrentRunJson}
                        >
                          Exportar .JSON
                        </Button>
                      </>
                    )}
                    <Badge
                      variant={
                        runState.status === "ok"
                          ? "default"
                          : runState.status === "running" || runState.status === "partial_error"
                            ? "secondary"
                            : "destructive"
                      }
                      className={runState.status === "ok" ? "bg-emerald-700 text-white" : ""}
                    >
                      {runState.status === "running" ? "en progreso..." : runState.status}
                    </Badge>
                    {runState.totalLatencyMs > 0 && (
                      <Badge variant="outline" className="tabular-nums">{runState.totalLatencyMs} ms</Badge>
                    )}
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {runState.results.map((stepRes) => {
                  const out = stepRes.output ?? {};
                  const routedPlatform =
                    stepRes.provider ||
                    (typeof out.routedPlatform === "string" ? out.routedPlatform : undefined);
                  const routedModel =
                    stepRes.model ||
                    (typeof out.routedModel === "string" ? out.routedModel : undefined);
                  const hits = Array.isArray(out.results)
                    ? (out.results as Array<{ title: string; url: string; snippet: string; engine: string }>)
                    : undefined;
                  const textOut = extractLlmText(out);
                  const audioOut = typeof out.audioBase64 === "string" ? out.audioBase64 : undefined;
                  const audioOutMime = typeof out.mimeType === "string" ? out.mimeType : "audio/mpeg";
                  const imageOut = typeof out.imageBase64 === "string" ? out.imageBase64 : undefined;
                  const imageUrlOut = typeof out.imageUrl === "string" ? out.imageUrl : undefined;

                  return (
                    <div
                      key={`${stepRes.stepIndex}-${stepRes.step}`}
                      className="rounded-lg border p-3.5 space-y-2.5 bg-background/50"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Badge variant="outline">Paso {stepRes.stepIndex + 1}</Badge>
                          <span className="font-medium text-sm">
                            {STEP_LABELS[stepRes.step] ?? stepRes.step}
                          </span>
                          {stepRes.cached && (
                            <Badge variant="default" className="text-[10px] bg-teal-700 text-white">
                              CACHE HIT
                            </Badge>
                          )}
                          {routedPlatform && routedPlatform !== "unknown" && (
                            <code className="text-xs text-muted-foreground">
                              {routedPlatform}
                              {routedModel && routedModel !== "unknown" ? ` / ${routedModel}` : ""}
                            </code>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          {stepRes.status !== "running" && (
                            <span className="text-xs text-muted-foreground tabular-nums">{stepRes.latencyMs} ms</span>
                          )}
                          <Badge
                            variant={
                              stepRes.status === "ok"
                                ? "secondary"
                                : stepRes.status === "running"
                                  ? "outline"
                                  : "destructive"
                            }
                          >
                            {stepRes.status === "running" ? "ejecutando..." : stepRes.status}
                          </Badge>
                        </div>
                      </div>

                      {stepRes.error && (
                        <p className="text-xs text-rose-400 bg-rose-950/30 border border-rose-800/40 rounded p-2">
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
                                className="block rounded-lg border bg-card/80 p-2 hover:border-teal-700/60 transition-colors"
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

                      {textOut && stepRes.step !== "search" && (
                        <div className="rounded-lg bg-card border p-3 text-sm whitespace-pre-wrap leading-relaxed">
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
                          className="rounded-lg border max-h-80 object-contain"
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

      {/* Automatización Programada (Cron / Intervalos) & Webhooks */}
      <Card className="bg-card/90 shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Automatización Programada (Cron) & Webhooks</CardTitle>
              <CardDescription className="text-xs mt-0.5">
                Ejecuta búsquedas y síntesis periódicas en segundo plano y envía el resultado a Discord, Telegram o n8n.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="outline">{schedulesList.length} tareas</Badge>
              <Button
                type="button"
                size="sm"
                variant={scheduleFormOpen ? "secondary" : "default"}
                className={!scheduleFormOpen ? "bg-teal-700 hover:bg-teal-600 text-white" : ""}
                onClick={() => {
                  setScheduleFormOpen((v) => !v);
                  setSchedMsg("");
                }}
              >
                {scheduleFormOpen ? "Cerrar formulario" : "+ Nueva tarea programada"}
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {scheduleFormOpen && (
            <div className="rounded-lg border bg-background/60 p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Nombre de la tarea</Label>
                  <Input
                    value={schedName}
                    onChange={(e) => setSchedName(e.target.value)}
                    placeholder="Ej. Boletín diario IA & Linux"
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Pipeline</Label>
                  <select
                    value={schedPipelineId}
                    onChange={(e) => setSchedPipelineId(e.target.value)}
                    className="flex h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                  >
                    {allPresets.map((pr) => (
                      <option key={`sched-p-${pr.id}`} value={pr.id}>
                        {pr.title} ({pr.id})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Perfil LLM</Label>
                  <select
                    value={schedProfile}
                    onChange={(e) => setSchedProfile(e.target.value as RoutingProfile)}
                    className="flex h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                  >
                    {ROUTING_PROFILE_OPTIONS.map((opt) => (
                      <option key={`sched-prof-${opt.id}`} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Consulta SearXNG o Prompt periódico</Label>
                <Input
                  value={schedQuery}
                  onChange={(e) => setSchedQuery(e.target.value)}
                  placeholder="Ej. Noticias importantes de ciberseguridad y open source últimas 24h"
                  className="h-8 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Intervalo (minutos)</Label>
                  <select
                    value={schedInterval}
                    onChange={(e) => setSchedInterval(Number(e.target.value))}
                    className="flex h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                  >
                    <option value={15}>Cada 15 minutos</option>
                    <option value={60}>Cada 1 hora</option>
                    <option value={360}>Cada 6 horas</option>
                    <option value={720}>Cada 12 horas</option>
                    <option value={1440}>Cada 24 horas</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Expresión Cron opcional (5 campos)</Label>
                  <Input
                    value={schedCronExpr}
                    onChange={(e) => setSchedCronExpr(e.target.value)}
                    placeholder="Ej. 0 9 * * * (todos los días 09:00)"
                    className="h-8 text-xs font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5 pb-1">
                    <span className="text-[11px] text-muted-foreground mr-1">Recetas rápidas:</span>
                    <button
                      type="button"
                      onClick={() => {
                        setSchedName("Radar diario con diff");
                        setSchedQuery("novedades self-hosting linux searxng");
                        setSchedProfile("fast");
                        setSchedOutputFormat("summary");
                        setSchedOnlyNotifyOnChange(true);
                        setSchedSaveQuota(true);
                      }}
                      className="text-[11px] px-2 py-0.5 rounded border border-teal-800/40 bg-card hover:bg-muted text-foreground transition"
                    >
                      Radar diario (diff)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSchedName("Guion exprés de voz");
                        setSchedQuery("resumen actualidad tecnológica breve");
                        setSchedProfile("fast");
                        setSchedOutputFormat("voice_script");
                        setSchedOnlyNotifyOnChange(false);
                        setSchedSaveQuota(true);
                      }}
                      className="text-[11px] px-2 py-0.5 rounded border border-teal-800/40 bg-card hover:bg-muted text-foreground transition"
                    >
                      Guion de voz
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSchedName("Borrador de notas y clips");
                        setSchedQuery("ideas y tendencias de automatización IA");
                        setSchedProfile("auto");
                        setSchedOutputFormat("draft");
                        setSchedOnlyNotifyOnChange(false);
                        setSchedSaveQuota(false);
                      }}
                      className="text-[11px] px-2 py-0.5 rounded border border-teal-800/40 bg-card hover:bg-muted text-foreground transition"
                    >
                      Borrador estructurado
                    </button>
                  </div>
                  <Label className="text-xs">Formato de Webhook</Label>
                  <select
                    value={schedWebhookType}
                    onChange={(e) => setSchedWebhookType(e.target.value as WebhookTargetType)}
                    className="flex h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                  >
                    <option value="discord">Discord Webhook (Embed)</option>
                    <option value="telegram">Telegram Bot API</option>
                    <option value="n8n">n8n / Automatización JSON</option>
                    <option value="generic">Webhook JSON Genérico</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Formato de Salida</Label>
                  <select
                    value={schedOutputFormat}
                    onChange={(e) => setSchedOutputFormat(e.target.value as "summary" | "voice_script" | "draft")}
                    className="flex h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                  >
                    <option value="summary">Resumen con fuentes</option>
                    <option value="voice_script">Guion de locución (voz)</option>
                    <option value="draft">Borrador estructurado</option>
                  </select>
                </div>
                <div className="flex items-center gap-2 pt-5">
                  <input
                    id="sched-diff-toggle"
                    type="checkbox"
                    checked={schedOnlyNotifyOnChange}
                    onChange={(e) => setSchedOnlyNotifyOnChange(e.target.checked)}
                    className="rounded border-input"
                  />
                  <Label htmlFor="sched-diff-toggle" className="text-xs cursor-pointer">
                    Solo notificar si cambia algo (diff)
                  </Label>
                </div>
                <div className="flex items-center gap-2 pt-5">
                  <input
                    id="sched-quota-toggle"
                    type="checkbox"
                    checked={schedSaveQuota}
                    onChange={(e) => setSchedSaveQuota(e.target.checked)}
                    className="rounded border-input"
                  />
                  <Label htmlFor="sched-quota-toggle" className="text-xs cursor-pointer">
                    Ahorro de cuota (evita reasoning pesado)
                  </Label>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1 sm:col-span-2">
                  <Label className="text-xs">URL del Webhook (opcional)</Label>
                  <Input
                    value={schedWebhookUrl}
                    onChange={(e) => setSchedWebhookUrl(e.target.value)}
                    placeholder="https://discord.com/api/webhooks/... o https://n8n.tudominio/webhook/..."
                    className="h-8 text-xs font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">
                    {schedWebhookType === "telegram" ? "Telegram Chat ID" : "Secreto HMAC (opcional)"}
                  </Label>
                  {schedWebhookType === "telegram" ? (
                    <Input
                      value={schedTelegramChatId}
                      onChange={(e) => setSchedTelegramChatId(e.target.value)}
                      placeholder="-1001234567890"
                      className="h-8 text-xs font-mono"
                    />
                  ) : (
                    <Input
                      value={schedWebhookSecret}
                      onChange={(e) => setSchedWebhookSecret(e.target.value)}
                      placeholder="Firma X-Signature-256"
                      className="h-8 text-xs font-mono"
                    />
                  )}
                </div>
              </div>

              {schedMsg && (
                <p className="text-xs font-medium text-muted-foreground bg-card border rounded px-2.5 py-1.5">
                  {schedMsg}
                </p>
              )}

              <div className="flex flex-wrap justify-end gap-2">
                {schedWebhookUrl.trim() && (
                  <Button type="button" size="sm" variant="outline" onClick={testScheduleWebhook}>
                    Probar Webhook
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  disabled={savingSchedule}
                  onClick={createNewSchedule}
                  className="bg-teal-700 hover:bg-teal-600 text-white"
                >
                  {savingSchedule ? "Guardando..." : "Guardar automatización"}
                </Button>
              </div>
            </div>
          )}

          {schedulesList.length === 0 ? (
            <div className="text-center py-6 text-sm text-muted-foreground border border-dashed rounded-lg">
              No hay tareas programadas todavía. Crea una para recibir resúmenes automáticos en Discord, Telegram o n8n.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tarea / Pipeline</TableHead>
                    <TableHead>Frecuencia</TableHead>
                    <TableHead>Destino Webhook</TableHead>
                    <TableHead>Próxima ejecución</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead className="text-right">Acciones</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {schedulesList.map((sc) => (
                    <TableRow key={sc.id}>
                      <TableCell className="text-xs">
                        <div className="font-medium">{sc.name}</div>
                        <div className="text-muted-foreground">
                          <code>{sc.pipelineId}</code> · {sc.runCount} ejecuciones
                        </div>
                      </TableCell>
                      <TableCell className="text-xs font-mono">
                        {sc.cronExpr ? `cron: ${sc.cronExpr}` : `cada ${sc.intervalMinutes} min`}
                      </TableCell>
                      <TableCell className="text-xs">
                        {sc.webhookUrl ? (
                          <Badge variant="secondary" className="uppercase text-[10px]">
                            {sc.webhookType} · {sc.outputFormat ?? "summary"}{sc.onlyNotifyOnChange ? " · diff" : ""}{sc.saveQuota ? " · cuota" : ""}
                          </Badge>
                        ) : (
                          <span className="text-muted-foreground">Solo historial</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs whitespace-nowrap tabular-nums">
                        {new Date(sc.nextRunAt).toLocaleString()}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Switch
                            checked={sc.enabled}
                            onCheckedChange={(val) => toggleScheduleEnabled(sc.id, val)}
                          />
                          {sc.lastStatus && (
                            <Badge
                              variant={sc.lastStatus === "ok" ? "default" : "destructive"}
                              className={`text-[10px] ${sc.lastStatus === "ok" ? "bg-emerald-700 text-white" : ""}`}
                            >
                              {sc.lastStatus}
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            className="h-7 px-2 text-xs"
                            disabled={runningScheduleId === sc.id}
                            onClick={() => triggerScheduleNow(sc.id)}
                          >
                            {runningScheduleId === sc.id ? "Ejecutando..." : "Ejecutar ahora"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-xs"
                            disabled={runningScheduleId === sc.id}
                            onClick={() => triggerScheduleNow(sc.id, true)}
                            title="Simular ejecución sin disparar webhook ni sumar ejecuciones"
                          >
                            Simular
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 px-1.5 text-xs text-rose-400"
                            onClick={() => removeSchedule(sc.id)}
                            title="Eliminar tarea"
                          >
                            ×
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Historial Persistente de Ejecuciones */}
      <Card className="bg-card/90 shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Historial Persistente de Ejecuciones</CardTitle>
              <CardDescription className="text-xs mt-0.5">
                Registro SQLite de ejecuciones anteriores para inspeccionar, reejecutar o exportar en .MD/.JSON.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">{historyRuns.length} registros</Badge>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => historyQuery.refetch()}
                disabled={historyQuery.isFetching}
              >
                {historyQuery.isFetching ? "Cargando..." : "Actualizar"}
              </Button>
              {historyRuns.length > 0 && (
                <Button type="button" variant="outline" size="sm" onClick={clearAllHistoryRuns}>
                  Vaciar historial
                </Button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-3">
            <Input
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Filtrar por consulta o texto de entrada..."
              className="h-8 text-xs bg-background/80"
            />
            <select
              value={historyPipelineFilter}
              onChange={(e) => setHistoryPipelineFilter(e.target.value)}
              className="flex h-8 w-full rounded-md border border-input bg-background/80 px-2.5 text-xs"
            >
              <option value="all">Todos los pipelines</option>
              {allPresets.map((p) => (
                <option key={`hist-opt-${p.id}`} value={p.id}>
                  {p.title} ({p.id})
                </option>
              ))}
            </select>
            <select
              value={historyStatusFilter}
              onChange={(e) => setHistoryStatusFilter(e.target.value)}
              className="flex h-8 w-full rounded-md border border-input bg-background/80 px-2.5 text-xs"
            >
              <option value="all">Todos los estados</option>
              <option value="ok">Completado (ok)</option>
              <option value="partial_error">Parcial (partial_error)</option>
              <option value="error">Error (error)</option>
            </select>
          </div>
        </CardHeader>
        <CardContent>
          {historyRuns.length === 0 ? (
            <div className="text-center py-8 text-sm text-muted-foreground border border-dashed rounded-lg">
              No hay ejecuciones guardadas que coincidan con el filtro actual.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Fecha / ID</TableHead>
                    <TableHead>Pipeline</TableHead>
                    <TableHead>Entrada</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead className="text-right">Latencia</TableHead>
                    <TableHead className="text-right">Acciones</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {historyRuns.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="text-xs whitespace-nowrap tabular-nums">
                        <div>{new Date(item.createdAt).toLocaleString()}</div>
                        <code className="text-[10px] text-muted-foreground">{item.id}</code>
                      </TableCell>
                      <TableCell className="text-xs">
                        <div className="font-medium">{item.pipelineId}</div>
                        <Badge variant="outline" className="text-[10px] uppercase mt-0.5">
                          {item.routingProfile} · {item.stepCount} pasos
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs max-w-xs">
                        <p className="line-clamp-2" title={item.inputSummary}>
                          {item.inputSummary}
                        </p>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            item.status === "ok"
                              ? "default"
                              : item.status === "partial_error"
                                ? "secondary"
                                : "destructive"
                          }
                          className={`text-[11px] ${item.status === "ok" ? "bg-emerald-700 text-white" : ""}`}
                        >
                          {item.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs whitespace-nowrap tabular-nums">
                        {item.totalLatencyMs} ms
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-xs"
                            onClick={() => inspectHistoryRun(item.id)}
                          >
                            Ver
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            className="h-7 px-2 text-xs"
                            disabled={isRunning}
                            onClick={() => replayHistoryRun(item.id)}
                          >
                            Reejecutar
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 px-1.5 text-xs"
                            onClick={() => exportHistoryRunFile(item.id, "md")}
                            title="Exportar Markdown"
                          >
                            .MD
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 px-1.5 text-xs"
                            onClick={() => exportHistoryRunFile(item.id, "json")}
                            title="Exportar JSON"
                          >
                            .JSON
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 px-1.5 text-xs text-rose-400"
                            onClick={() => deleteHistoryRunItem(item.id)}
                            title="Eliminar registro"
                          >
                            ×
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="bg-card/90 shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Caché TTL y Telemetría de Salud Real</CardTitle>
              <CardDescription className="text-xs mt-0.5">
                Caché LRU en memoria para SearXNG (10m) y LLM determinista (5m) + monitor de salud dinámico.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {cacheStats && (
                <>
                  <Badge variant="secondary" className="tabular-nums">
                    Caché: {cacheStats.entries}/{cacheStats.maxEntries} ({cacheStats.hitRate}% hit)
                  </Badge>
                  <Badge variant="outline" className="tabular-nums">
                    SearXNG: {cacheStats.byNamespace.search} · LLM: {cacheStats.byNamespace.llm}
                  </Badge>
                  <Button type="button" variant="outline" size="sm" onClick={clearAllCache}>
                    Vaciar caché
                  </Button>
                </>
              )}
              {activeCooldowns > 0 && (
                <Badge variant="destructive">{activeCooldowns} en cooldown</Badge>
              )}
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
        <CardContent className="space-y-4">
          <DoomsdayTelemetryPanel ttftGuard={healthQuery.data?.ttftGuard} streamWatchdog={healthQuery.data?.streamWatchdog} flightRecorder={healthQuery.data?.flightRecorder} quota={healthQuery.data?.quota} />
          <div className="mt-4">
            <RaceTelemetryCard />
          </div>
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
                            <Badge variant="default" className="bg-emerald-700 text-white">Óptimo</Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">
                          <span className="text-emerald-400">{entry.successes}</span>
                          {" / "}
                          <span className={entry.failures > 0 ? "text-rose-400" : ""}>{entry.failures}</span>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">{entry.avgLatencyMs} ms</TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">
                          {entry.penaltyScore > 0 ? `-${entry.penaltyScore}` : "0"}
                        </TableCell>
                        <TableCell className="text-xs max-w-xs">
                          {entry.lastErrorCategory && entry.consecutiveFailures > 0 ? (
                            <div>
                              <span className="font-medium text-rose-400">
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
