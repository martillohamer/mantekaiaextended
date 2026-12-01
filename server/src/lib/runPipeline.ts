import { z } from "zod";
import { runChatCompletion } from "./runChatCompletion.js";
import { runImageGeneration } from "./runImageGeneration.js";
import { runAudioTranscription } from "./runAudioTranscription.js";
import { runAudioSpeech } from "./runAudioSpeech.js";
import { runWebSearch } from "./runWebSearch.js";
import { classifyError, recordExecutionTelemetry, type ErrorCategory } from "../services/realHealth.js";
import { normalizeRoutingProfile, type RoutingProfile } from "./routingProfiles.js";
import { sessionMemory } from "./sessionMemory.js";
import { savePipelineRun } from "./pipelineHistory.js";

const pipelineStepSchema = z.object({
  type: z.enum(["stt", "tts", "llm", "image", "embedding", "search"]),
  inputKey: z.string().optional(),
  outputKey: z.string(),
  params: z.record(z.any()).optional(),
});

const pipelineSchema = z.object({
  pipelineId: z.string().optional(),
  sessionId: z.string().max(128).optional(),
  steps: z.array(pipelineStepSchema).min(1),
  input: z.record(z.any()).optional(),
  continueOnError: z.boolean().optional(),
  bypassCache: z.boolean().optional(),
  routingProfile: z.enum(["auto", "fast", "reasoning", "cheap"]).optional(),
});

export interface PipelineStepResult {
  step: string;
  outputKey?: string;
  status: "ok" | "error";
  model?: string;
  provider?: string;
  latencyMs: number;
  cached?: boolean;
  output?: unknown;
  error?: string;
  errorCategory?: ErrorCategory;
}

export interface PipelineRunResult {
  runId?: string;
  pipelineId?: string;
  sessionId?: string;
  sessionMessageCount?: number;
  routingProfile: RoutingProfile;
  status: "ok" | "partial_error";
  results: PipelineStepResult[];
  finalOutput: Record<string, unknown>;
}

export type PipelineStreamEvent =
  | { type: "pipeline_start"; pipelineId?: string; sessionId?: string; routingProfile: RoutingProfile; totalSteps: number; timestamp: number }
  | { type: "step_start"; stepIndex: number; step: string; outputKey: string; routingProfile: RoutingProfile; timestamp: number }
  | { type: "step_complete"; stepIndex: number; result: PipelineStepResult; timestamp: number }
  | { type: "step_error"; stepIndex: number; result: PipelineStepResult; timestamp: number }
  | { type: "pipeline_complete"; result: PipelineRunResult; timestamp: number };

export interface RunPipelineOptions {
  onEvent?: (event: PipelineStreamEvent) => void;
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function extractTextFromValue(value: unknown): string {
  if (typeof value === "string") return value;
  const rec = asRecord(value);
  if (rec.response && typeof rec.response === "object") {
    const nested = extractTextFromValue(rec.response);
    if (nested) return nested;
  }
  if (typeof rec.text === "string") return rec.text;
  if (typeof rec.content === "string") return rec.content;
  if (typeof rec.prompt === "string") return rec.prompt;
  if (typeof rec.query === "string") return rec.query;

  if (Array.isArray(rec.choices) && rec.choices.length > 0) {
    const firstChoice = asRecord(rec.choices[0]);
    const message = asRecord(firstChoice.message);
    if (typeof message.content === "string") {
      return message.content;
    }
  }
  return "";
}

function extractFailureTarget(
  error: unknown,
  stepParams: Record<string, unknown>,
  stepType: string,
): { platform: string; modelId: string } {
  const errRec = asRecord(error);
  const platform =
    typeof errRec.routedPlatform === "string"
      ? errRec.routedPlatform
      : typeof errRec.platform === "string"
        ? errRec.platform
        : typeof stepParams.platform === "string"
          ? stepParams.platform
          : "pipeline";

  const modelId =
    typeof errRec.routedModel === "string"
      ? errRec.routedModel
      : typeof errRec.model === "string"
        ? errRec.model
        : typeof stepParams.model === "string"
          ? stepParams.model
          : stepType;

  return { platform, modelId };
}

function tryPersistRun(params: {
  pipelineId?: string;
  sessionId?: string;
  routingProfile: RoutingProfile;
  status: "ok" | "partial_error" | "error";
  totalLatencyMs: number;
  input?: Record<string, unknown>;
  results: PipelineStepResult[];
}): string | undefined {
  try {
    return savePipelineRun(params).id;
  } catch {
    return undefined;
  }
}

export async function runPipeline(rawInput: unknown, options?: RunPipelineOptions): Promise<PipelineRunResult> {
  const parsed = pipelineSchema.parse(rawInput);
  const { pipelineId, steps, input, continueOnError = false, bypassCache = false } = parsed;
  const sessionId = parsed.sessionId?.trim() || undefined;
  const pipelineProfile = normalizeRoutingProfile(parsed.routingProfile);
  const pipelineStart = Date.now();
  const context: Record<string, unknown> = { ...(input ?? {}) };
  const results: PipelineStepResult[] = [];
  let hasErrors = false;

  const priorSessionMessages = sessionId
    ? sessionMemory.getMessages(sessionId).map((m) => ({ role: m.role, content: m.content }))
    : [];

  const initialUserTurn = extractTextFromValue(input);
  let lastAssistantTurn = "";

  options?.onEvent?.({
    type: "pipeline_start",
    pipelineId,
    sessionId,
    routingProfile: pipelineProfile,
    totalSteps: steps.length,
    timestamp: pipelineStart,
  });

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const stepStart = Date.now();
    const stepParams = asRecord(step.params);
    const stepProfile = stepParams.routingProfile
      ? normalizeRoutingProfile(stepParams.routingProfile)
      : pipelineProfile;

    options?.onEvent?.({
      type: "step_start",
      stepIndex: i,
      step: step.type,
      outputKey: step.outputKey,
      routingProfile: stepProfile,
      timestamp: stepStart,
    });

    try {
      const inputData = step.inputKey ? context[step.inputKey] : context;

      let output: unknown;
      switch (step.type) {
        case "llm": {
          const rec = asRecord(inputData);
          const rawMessages = Array.isArray(rec.messages)
            ? rec.messages
            : Array.isArray(stepParams.messages)
              ? stepParams.messages
              : [];
          const fallbackText =
            extractTextFromValue(inputData) ||
            (typeof stepParams.prompt === "string"
              ? stepParams.prompt
              : typeof stepParams.text === "string"
                ? stepParams.text
                : "");
          const currentMessages =
            rawMessages.length > 0
              ? (rawMessages as Parameters<typeof runChatCompletion>[0]["messages"])
              : ([{ role: "user", content: fallbackText || "Hola" }] as Parameters<typeof runChatCompletion>[0]["messages"]);

          const combinedMessages =
            priorSessionMessages.length > 0
              ? ([...priorSessionMessages, ...currentMessages] as Parameters<typeof runChatCompletion>[0]["messages"])
              : currentMessages;

          output = await runChatCompletion({
            ...(stepParams as Record<string, unknown>),
            routingProfile: stepProfile,
            bypassCache,
            messages: combinedMessages,
          });
          const assistantExtracted = extractTextFromValue(output);
          if (assistantExtracted) lastAssistantTurn = assistantExtracted;
          break;
        }
        case "image": {
          const rawPrompt =
            extractTextFromValue(inputData) ||
            (typeof stepParams.prompt === "string" ? stepParams.prompt : "");
          output = await runImageGeneration({ ...(stepParams as Record<string, unknown>), prompt: rawPrompt });
          break;
        }
        case "stt": {
          const rec = asRecord(inputData);
          const rawAudio =
            typeof rec.audio === "string"
              ? rec.audio
              : typeof inputData === "string"
                ? inputData
                : typeof stepParams.audio === "string"
                  ? stepParams.audio
                  : "";
          output = await runAudioTranscription({ ...(stepParams as Record<string, unknown>), audio: rawAudio });
          break;
        }
        case "tts": {
          const rawText =
            extractTextFromValue(inputData) ||
            (typeof stepParams.input === "string"
              ? stepParams.input
              : typeof stepParams.text === "string"
                ? stepParams.text
                : "");
          output = await runAudioSpeech({ ...(stepParams as Record<string, unknown>), input: rawText });
          break;
        }
        case "search": {
          const rec = asRecord(inputData);
          const rawQuery =
            typeof rec.query === "string"
              ? rec.query
              : extractTextFromValue(inputData) ||
                (typeof stepParams.query === "string"
                  ? stepParams.query
                  : typeof stepParams.text === "string"
                    ? stepParams.text
                    : "");
          output = await runWebSearch({
            ...(stepParams as Record<string, unknown>),
            bypassCache,
            query: rawQuery,
          });
          break;
        }
        default:
          throw new Error(`Unsupported step type: ${step.type}`);
      }

      const outRec = asRecord(output);
      const modelId = typeof outRec.routedModel === "string" ? outRec.routedModel : "unknown";
      const platform = typeof outRec.routedPlatform === "string" ? outRec.routedPlatform : "unknown";
      const latencyMs = typeof outRec.latencyMs === "number" ? outRec.latencyMs : Date.now() - stepStart;
      const cached = outRec.cached === true;

      if (!cached) {
        recordExecutionTelemetry({
          platform,
          modelId,
          latencyMs,
          success: true,
          step: step.type,
        });
      }

      const stepResult: PipelineStepResult = {
        step: step.type,
        outputKey: step.outputKey,
        status: "ok",
        model: modelId,
        provider: platform,
        latencyMs,
        cached,
        output,
      };

      context[step.outputKey] = output;
      results.push(stepResult);

      options?.onEvent?.({
        type: "step_complete",
        stepIndex: i,
        result: stepResult,
        timestamp: Date.now(),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const latencyMs = Date.now() - stepStart;
      const errorCategory = classifyError(error);
      const target = extractFailureTarget(error, stepParams, step.type);

      recordExecutionTelemetry({
        platform: target.platform,
        modelId: target.modelId,
        latencyMs,
        success: false,
        errorCategory,
        errorMessage: message,
        step: step.type,
      });

      const stepResult: PipelineStepResult = {
        step: step.type,
        outputKey: step.outputKey,
        status: "error",
        latencyMs,
        error: message,
        errorCategory,
      };

      hasErrors = true;
      context[step.outputKey] = null;
      results.push(stepResult);

      options?.onEvent?.({
        type: "step_error",
        stepIndex: i,
        result: stepResult,
        timestamp: Date.now(),
      });

      if (!continueOnError) {
        tryPersistRun({
          pipelineId,
          sessionId,
          routingProfile: pipelineProfile,
          status: "error",
          totalLatencyMs: Date.now() - pipelineStart,
          input,
          results,
        });
        if (error && typeof error === "object") {
          (error as Record<string, unknown>).pipelineResults = results;
          (error as Record<string, unknown>).partialOutput = context;
        }
        throw error;
      }
    }
  }

  let sessionMessageCount: number | undefined;
  if (sessionId && (initialUserTurn || lastAssistantTurn)) {
    const rec = sessionMemory.appendTurn(sessionId, initialUserTurn, lastAssistantTurn, pipelineId);
    sessionMessageCount = rec.messages.length;
  }

  const finalStatus: "ok" | "partial_error" = hasErrors ? "partial_error" : "ok";
  const runId = tryPersistRun({
    pipelineId,
    sessionId,
    routingProfile: pipelineProfile,
    status: finalStatus,
    totalLatencyMs: Date.now() - pipelineStart,
    input,
    results,
  });

  const finalResult: PipelineRunResult = {
    runId,
    pipelineId,
    sessionId,
    sessionMessageCount,
    routingProfile: pipelineProfile,
    status: finalStatus,
    results,
    finalOutput: context,
  };

  options?.onEvent?.({
    type: "pipeline_complete",
    result: finalResult,
    timestamp: Date.now(),
  });

  return finalResult;
}
