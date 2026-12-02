import { Router, Request, Response } from 'express';
import { videoStudioSchema, runVideoStudio } from '../lib/runVideoStudio.js';

export const videoRouter = Router();

videoRouter.post('/v1/video/studio', async (req: Request, res: Response) => {
  const parsed = videoStudioSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: {
        message: 'Parámetros inválidos para /v1/video/studio',
        type: 'invalid_request_error',
        code: 'invalid_video_studio_request',
        details: parsed.error.flatten(),
      },
    });
    return;
  }

  try {
    const result = await runVideoStudio(parsed.data);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Disposition', 'attachment; filename="manteka-video-studio.mp4"');
    res.setHeader('X-Routed-Via', `local-video-studio/${parsed.data.tier}`);
    res.setHeader('X-Video-Model', result.routedModel);
    res.setHeader('X-Video-Scenes', String(result.sceneCount));
    res.setHeader('X-Video-Duration-Sec', String(result.durationSec));
    res.setHeader('X-Video-Aspect-Ratio', parsed.data.aspect_ratio);
    res.setHeader('X-Video-Voice', parsed.data.voice);
    res.status(200).send(result.video);
  } catch (err: unknown) {
    console.error('[VideoStudio] Error:', err);
    const msg = err instanceof Error ? err.message : 'Error generando el vídeo en Video Studio';
    res.status(500).json({
      error: {
        message: msg,
        type: 'server_error',
        code: 'video_studio_failed',
      },
    });
  }
});
