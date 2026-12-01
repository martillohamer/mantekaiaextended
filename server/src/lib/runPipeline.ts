import { z } from 'zod';
import { runChatCompletion } from './runChatCompletion.js';
import { runImageGeneration } from './runImageGeneration.js';
import { runAudioTranscription } from './runAudioTranscription.js';
import { runAudioSpeech } from './runAudioSpeech.js';
import { runWebSearch } from './runWebSearch.js';
import { classifyError, recordExecutionTelemetry, type ErrorCategory } from '../services/realHealth.js';

const pipelineStepSchema = z.object({
  type: z.enum(['stt', 'tts', 'llm', 'image', 'embedding', 'search']),
  inputKey: z.string().optional(),
  outputKey: z.string(),
  params: z.record(z.any()).optional(),
});

const pipelineSchema = z.object({
  pipelineId: z.string().optional(),
  steps: z.array(pipelineStepSchema).min(1),
  input: z.record(z.any()).optional(),
  continueOnError: z.boolean().optional(),
});

export interface PipelineStepResult {
  step: string;
  status: 'ok' | 'error';
  model?: string;
  provider?: string;
  latencyMs: number;
  output?: unknown;
  error?: string;
  errorCategory?: ErrorCategory;
}

export interface PipelineRunResult {
  pipelineId?: string;
  status: 'ok' | 'partial_error';
  results: PipelineStepResult[];
  finalOutput: Record<string, unknown>;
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

  // Salida estándar de runChatCompletion (OpenAI ChatCompletionResponse)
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

export async function runPipeline(rawInput: unknown): Promise<PipelineRunResult> {
  const parsed = pipelineSchema.parse(rawInput);
  const { pipelineId, steps, input, continueOnError = false } = parsed;
  const context: Record<string, unknown> = { ...(input ?? {}) };
  const results: PipelineStepResult[] = [];
  let hasErrors = false;

  for (const step of steps) {
    const stepStart = Date.now();
    try {
      // Si el paso define inputKey, lee esa clave; si no, hace fallback al contexto inicial (input)
      const inputData = step.inputKey ? context[step.inputKey] : context;

      let output: unknown;
      switch (step.type) {
        case 'llm': {
          const p = asRecord(step.params);
          const rec = asRecord(inputData);
          const rawMessages = Array.isArray(rec.messages)
            ? rec.messages
            : Array.isArray(p.messages)
              ? p.messages
              : [];
          const fallbackText =
            extractTextFromValue(inputData) ||
            (typeof p.prompt === "string" ? p.prompt : typeof p.text === "string" ? p.text : "");
          const messages =
            rawMessages.length > 0
              ? (rawMessages as Parameters<typeof runChatCompletion>[0]["messages"])
              : ([{ role: "user", content: fallbackText || "Hola" }] as Parameters<typeof runChatCompletion>[0]["messages"]);
          output = await runChatCompletion({ ...(p as Record<string, unknown>), messages });
          break;
        }
        case 'image': {
          const p = asRecord(step.params);
          const rawPrompt =
            extractTextFromValue(inputData) ||
            (typeof p.prompt === "string" ? p.prompt : "");
          output = await runImageGeneration({ ...(p as Record<string, unknown>), prompt: rawPrompt });
          break;
        }
        case 'stt': {
          const p = asRecord(step.params);
          const rec = asRecord(inputData);
          const rawAudio =
            typeof rec.audio === "string"
              ? rec.audio
              : typeof inputData === "string"
                ? inputData
                : typeof p.audio === "string"
                  ? p.audio
                  : "";
          output = await runAudioTranscription({ ...(p as Record<string, unknown>), audio: rawAudio });
          break;
        }
        case 'tts': {
          const p = asRecord(step.params);
          const rawText =
            extractTextFromValue(inputData) ||
            (typeof p.input === "string" ? p.input : typeof p.text === "string" ? p.text : "");
          output = await runAudioSpeech({ ...(p as Record<string, unknown>), input: rawText });
          break;
        }
        case 'search': {
          const p = asRecord(step.params);
          const rec = asRecord(inputData);
          const rawQuery =
            typeof rec.query === "string"
              ? rec.query
              : extractTextFromValue(inputData) ||
                (typeof p.query === "string" ? p.query : typeof p.text === "string" ? p.text : "");
          output = await runWebSearch({ ...(p as Record<string, unknown>), query: rawQuery });
          break;
        }
        default:
          throw new Error(`Unsupported step type: ${step.type}`);
      }

      const outRec = asRecord(output);
      const modelId = typeof outRec.routedModel === 'string' ? outRec.routedModel : 'unknown';
      const platform = typeof outRec.routedPlatform === 'string' ? outRec.routedPlatform : 'unknown';
      const latencyMs = typeof outRec.latencyMs === 'number' ? outRec.latencyMs : Date.now() - stepStart;

      recordExecutionTelemetry({
        platform,
        modelId,
        latencyMs,
        success: true,
        step: step.type,
      });

      context[step.outputKey] = output;
      results.push({
        step: step.type,
        status: 'ok',
        model: modelId,
        provider: platform,
        latencyMs,
        output,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const latencyMs = Date.now() - stepStart;
      const errorCategory = classifyError(error);
      const stepParams = asRecord(step.params);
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

      hasErrors = true;
      context[step.outputKey] = null;
      results.push({
        step: step.type,
        status: 'error',
        latencyMs,
        error: message,
        errorCategory,
      });

      if (!continueOnError) {
        if (error && typeof error === "object") {
          (error as Record<string, unknown>).pipelineResults = results;
          (error as Record<string, unknown>).partialOutput = context;
        }
        throw error;
      }
    }
  }

  return {
    pipelineId,
    status: hasErrors ? 'partial_error' : 'ok',
    results,
    finalOutput: context,
  };
}
