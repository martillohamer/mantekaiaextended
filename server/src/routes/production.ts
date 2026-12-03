import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { buildProductionPlan } from "../lib/productionDirector.js";
import { authenticateClient } from "../lib/clientAuth.js";

const router = Router();

const directorSchema = z.object({
  topic: z.string().min(1).max(2000),
  platform: z.enum(["tiktok", "reels", "shorts", "instagram", "youtube", "facebook", "cinema"]).optional(),
  aspect_ratio: z.string().optional(),
  style: z.string().optional(),
  scene_count: z.number().int().min(1).max(8).optional(),
  duration_sec: z.number().int().min(6).max(90).optional(),
  language: z.enum(["es", "en"]).optional(),
  mode: z.enum(["t2v", "i2v", "s2v", "animate"]).optional(),
  generate_images: z.boolean().optional(),
  model: z.string().optional(),
});

router.post("/v1/production/director", async (req: Request, res: Response) => {
  if (req.headers.authorization && !authenticateClient(req, res)) return;
  const parsed = directorSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: {
        message: "Invalid production director payload",
        type: "invalid_request_error",
        details: parsed.error.flatten(),
      },
    });
    return;
  }

  const proto = (req.headers["x-forwarded-proto"] as string)?.split(",")?.[0]?.trim() || req.protocol;
  const host = (req.headers["x-forwarded-host"] as string)?.split(",")?.[0]?.trim() || req.get("host");
  const inferredBase = host ? `${proto}://${host}` : undefined;

  const plan = await buildProductionPlan({
    topic: parsed.data.topic,
    platform: parsed.data.platform,
    aspectRatio: parsed.data.aspect_ratio,
    style: parsed.data.style,
    sceneCount: parsed.data.scene_count,
    durationSec: parsed.data.duration_sec,
    language: parsed.data.language,
    mode: parsed.data.mode,
    generateImages: parsed.data.generate_images,
    publicBase: inferredBase,
    model: parsed.data.model,
  });

  res.status(200).json({
    object: "production.plan",
    created: Math.floor(Date.now() / 1000),
    plan,
  });
});

export default router;
