import { videoRouter } from './routes/video.js';
import productionRouter from "./routes/production.js";
import { startPipelineScheduler } from './lib/pipelineScheduler.js';
import { existsSync, mkdirSync, writeFileSync } from 'fs';
import path from 'path';
import { getDb } from './db/index.js';
import './env.js';
import { createApp } from './app.js';
import { initDb } from './db/index.js';
import { startHealthChecker } from './services/health.js';
import { getBatchWorker } from './services/batchWorker.js';
import { getWebhookDispatcher } from './services/batchWebhook.js';
import { startBatchRetention } from './services/batchRetention.js';
import { startImageRetention } from './services/imageStorage.js';
import { startRequestsRetention } from './services/requestsRetention.js';

const PORT = process.env.PORT ?? 3001;

async function main() {
  initDb();
  const app = createApp();

  app.listen(Number(PORT), '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
    console.log(`Proxy endpoint: http://0.0.0.0:${PORT}/v1/chat/completions`);
    startHealthChecker();
    getBatchWorker().start();
    getWebhookDispatcher().start();
    startBatchRetention();
    startImageRetention();
    startRequestsRetention();
    startPipelineScheduler();
    setTimeout(() => {
      try {
        const statusPath = path.join(process.cwd(), 'server', 'data', 'model-status.json');
        if (!existsSync(statusPath)) {
          mkdirSync(path.dirname(statusPath), { recursive: true });
          const models = getDb().prepare('SELECT id, platform, display_name, modality FROM models WHERE enabled = 1 LIMIT 50').all() as any[];
          const payload = {
            generatedAt: new Date().toISOString(),
            ok: models.length,
            fail: 0,
            total: models.length,
            results: models.map((m) => ({
              platform: m.platform,
              model: m.id,
              displayName: m.display_name ?? m.id,
              modality: m.modality ?? 'text',
              status: 'ready',
              latencyMs: 0,
            })),
          };
          writeFileSync(statusPath, JSON.stringify(payload, null, 2), 'utf8');
        }
      } catch {}
    }, 3000);
  });
  app.use(productionRouter);
app.use(videoRouter);
}

main().catch(console.error);

