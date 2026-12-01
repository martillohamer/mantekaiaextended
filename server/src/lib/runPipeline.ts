import { z } from 'zod';
import { runChatCompletion } from './runChatCompletion.js';
import { runImageGeneration } from './runImageGeneration.js';
import { runAudioTranscription } from './runAudioTranscription.js';
import { runAudioSpeech } from './runAudioSpeech.js';
import { classifyError, recordExecutionTelemetry } from '../services/realHealth.js';

const pipelineStepSchema = z.object({
  type: z.enum(['stt', 'tts', 'llm', 'image', 'embedding']),
  inputKey: z.string().optional(),
  outputKey: z.string(),
  params: z.record(z.any()).optional(),
});

const pipelineSchema = z.object({
  pipelineId: z.string().optional(),
  steps: z.array(pipelineStepSchema).min(1),
});

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

export async function runPipeline(input: unknown) {
  const parsed = pipelineSchema.parse(input);
  const { pipelineId, steps } = parsed;
  const context: Record<string, unknown> = {};
  const results: Array<Record<string, unknown>> = [];

  for (const step of steps) {
    const stepStart = Date.now();
    try {
      let inputData;
      if (step.inputKey) {
        inputData = context[step.inputKey];
      }

      let output;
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
            typeof rec.text === "string"
              ? rec.text
              : typeof inputData === "string"
                ? inputData
                : typeof p.prompt === "string"
                  ? p.prompt
                  : "";
          const messages =
            rawMessages.length > 0
              ? (rawMessages as Parameters<typeof runChatCompletion>[0]["messages"])
              : ([{ role: "user", content: fallbackText || "Hola" }] as Parameters<typeof runChatCompletion>[0]["messages"]);
          output = await runChatCompletion({ ...(p as Record<string, unknown>), messages });
          break;
        }
        case 'image': {
          const p = asRecord(step.params);
          const rec = asRecord(inputData);
          const rawPrompt =
            typeof rec.text === "string"
              ? rec.text
              : typeof inputData === "string"
                ? inputData
                : typeof p.prompt === "string"
                  ? p.prompt
                  : "";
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
          const rec = asRecord(inputData);
          const rawInput =
            typeof rec.text === "string"
              ? rec.text
              : typeof inputData === "string"
                ? inputData
                : typeof p.input === "string"
                  ? p.input
                  : "";
          output = await runAudioSpeech({ ...(p as Record<string, unknown>), input: rawInput });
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
        model: output.routedModel,
        provider: output.routedPlatform,
        latencyMs: output.latencyMs,
        output: output,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const stepParams = asRecord(step.params);
      recordExecutionTelemetry({
        platform: typeof stepParams.platform === 'string' ? stepParams.platform : 'pipeline',
        modelId: typeof stepParams.model === 'string' ? stepParams.model : step.type,
        latencyMs: Date.now() - stepStart,
        success: false,
        errorCategory: classifyError(error),
        errorMessage: message,
        step: step.type,
      });
      results.push({
        step: step.type,
        error: message,
      });
      throw error;
    }
  }

  return {
    pipelineId,
    results,
    finalOutput: context,
  };
}
