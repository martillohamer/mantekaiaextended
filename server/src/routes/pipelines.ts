import { Router } from 'express';
import { runPipeline } from '../lib/runPipeline.js';

const router = Router();

const predefinedPipelines = [
  {
    id: 'voice-to-reply',
    steps: [
      { type: 'stt', outputKey: 'transcription' },
      { type: 'llm', inputKey: 'transcription', outputKey: 'response' },
      { type: 'tts', inputKey: 'response', outputKey: 'audio' },
    ],
  },
  {
    id: 'prompt-to-visual-brief',
    steps: [
      { type: 'llm', outputKey: 'prompt' },
      { type: 'image', inputKey: 'prompt', outputKey: 'image' },
    ],
  },
  {
    id: 'voice-brief',
    steps: [
      { type: 'stt', outputKey: 'transcription' },
      { type: 'llm', inputKey: 'transcription', outputKey: 'script' },
      { type: 'tts', inputKey: 'script', outputKey: 'audio' },
      { type: 'image', inputKey: 'script', outputKey: 'image' },
    ],
  },
  {
    id: 'search-and-synthesize',
    steps: [
      { type: 'search', outputKey: 'searchResults' },
      { type: 'llm', inputKey: 'searchResults', outputKey: 'answer' },
    ],
  },
  {
    id: 'search-voice-brief',
    steps: [
      { type: 'search', outputKey: 'searchResults' },
      { type: 'llm', inputKey: 'searchResults', outputKey: 'script' },
      { type: 'tts', inputKey: 'script', outputKey: 'audio' },
    ],
  },
];

router.get('/v1/pipelines', (_req, res) => {
  res.json({ pipelines: predefinedPipelines.map(p => p.id) });
});

router.post('/v1/pipelines/run', async (req, res, next) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const pipelineId = typeof body.pipelineId === 'string' ? body.pipelineId : undefined;
    let steps;

    if (pipelineId) {
      const pipeline = predefinedPipelines.find(p => p.id === pipelineId);
      if (!pipeline) {
        return res.status(404).json({ error: 'Pipeline not found' });
      }
      steps = pipeline.steps;
    } else {
      steps = body.steps;
    }

    const result = await runPipeline({
      pipelineId,
      steps,
      input: body.input,
      continueOnError: body.continueOnError,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
});

export default router;
