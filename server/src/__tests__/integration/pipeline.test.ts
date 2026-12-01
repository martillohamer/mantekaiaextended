import { describe, it, expect } from 'vitest';
import request from 'supertest';
import app from '../../src/app.js';

describe('Pipeline Endpoints', () => {
  it('should list predefined pipelines', async () => {
    const response = await request(app).get('/v1/pipelines');
    expect(response.status).toBe(200);
    expect(response.body.pipelines).toContain('voice-to-reply');
  });

  it('should run a predefined pipeline', async () => {
    const response = await request(app)
      .post('/v1/pipelines/run')
      .send({ pipelineId: 'voice-to-reply' });
    expect(response.status).toBe(200);
    expect(response.body.pipelineId).toBe('voice-to-reply');
    expect(response.body.results.length).toBe(3);
  });

  it('should run a custom pipeline', async () => {
    const response = await request(app)
      .post('/v1/pipelines/run')
      .send({
        steps: [
          { type: 'llm', outputKey: 'text' },
          { type: 'tts', inputKey: 'text', outputKey: 'audio' },
        ],
      });
    expect(response.status).toBe(200);
    expect(response.body.results.length).toBe(2);
  });
});
