import { runImageGeneration } from "./runImageGeneration.js";
import { storeImage } from "../services/imageStorage.js";

export type TargetPlatform = "tiktok" | "reels" | "shorts" | "instagram" | "youtube" | "facebook" | "cinema";

export interface ProductionDirectorInput {
  topic: string;
  platform?: TargetPlatform;
  aspectRatio?: string;
  style?: string;
  sceneCount?: number;
  durationSec?: number;
  language?: "es" | "en";
  mode?: "t2v" | "i2v" | "s2v" | "animate";
  generateImages?: boolean;
  publicBase?: string;
}

export interface CameraScenePlan {
  sceneNumber: number;
  beat: "hook" | "development" | "climax" | "payoff";
  durationSec: number;
  narration: string;
  cameraShot: string;
  cameraMovement: string;
  lighting: string;
  subjectAction: string;
  imagePrompt: string;
  motionPrompt: string;
  wanMode: "t2v" | "i2v" | "s2v" | "animate";
  imageUrl?: string;
  routedVia?: string;
}

export interface ProductionPlan {
  title: string;
  platform: TargetPlatform;
  aspectRatio: string;
  recommendedSize: string;
  style: string;
  totalDurationSec: number;
  hookSummary: string;
  fullScript: string;
  scenes: CameraScenePlan[];
  wanExportManifest: {
    engine: "wan2.2";
    recommendedTask: string;
    aspectRatio: string;
    fps: number;
    scenes: Array<{
      scene: number;
      task: string;
      prompt: string;
      motion: string;
      durationSec: number;
    }>;
  };
}

const PLATFORM_DEFAULTS: Record<TargetPlatform, { aspectRatio: string; size: string; fps: number }> = {
  tiktok: { aspectRatio: "9:16", size: "1024x1792", fps: 30 },
  reels: { aspectRatio: "9:16", size: "1024x1792", fps: 30 },
  shorts: { aspectRatio: "9:16", size: "1024x1792", fps: 30 },
  instagram: { aspectRatio: "4:5", size: "1024x1280", fps: 30 },
  facebook: { aspectRatio: "4:5", size: "1024x1280", fps: 30 },
  youtube: { aspectRatio: "16:9", size: "1792x1024", fps: 30 },
  cinema: { aspectRatio: "21:9", size: "1792x768", fps: 24 },
};

const ASPECT_TO_SIZE: Record<string, string> = {
  "9:16": "1024x1792",
  "4:5": "1024x1280",
  "1:1": "1024x1024",
  "16:9": "1792x1024",
  "21:9": "1792x768",
};

const CAMERA_MOVEMENTS = [
  "smooth dolly-in toward subject with subtle parallax",
  "slow lateral tracking shot following main action",
  "crane tilt-up revealing full environment and horizon",
  "dynamic handheld push-in with controlled micro-shake",
];

const CAMERA_SHOTS = [
  "medium close-up eye-level shot",
  "low-angle heroic medium-wide shot",
  "over-the-shoulder cinematic framing",
  "high-angle wide establishing shot",
];

const LIGHTING_PRESETS = [
  "warm golden rim light, soft key fill, deep moody shadows",
  "high-contrast practical neon and tungsten studio lighting",
  "crisp morning daylight with clean directional key light",
  "dramatic chiaroscuro side lighting with subtle atmospheric haze",
];

const BEATS: Array<"hook" | "development" | "climax" | "payoff"> = [
  "hook",
  "development",
  "climax",
  "payoff",
];

function buildNarration(topic: string, index: number, total: number, beat: string, lang: "es" | "en"): string {
  if (lang === "en") {
    if (index === 0) return `First 3 seconds: ${topic} starts right at the peak moment to lock attention.`;
    if (index === total - 1) return `Final frame on ${topic}: clear takeaway, strong visual punch, and save prompt.`;
    return `Scene ${index + 1} (${beat}): ${topic} builds tension and visual progression.`;
  }
  if (index === 0) return `Arranque directo con ${topic}: entramos de lleno en el momento más llamativo desde el primer segundo.`;
  if (index === total - 1) return `Cierre con fuerza sobre ${topic}: remate visual limpio y listo para compartir.`;
  return `Plano ${index + 1} (${beat}): avanzamos en ${topic} con cambio de encuadre y ritmo sostenido.`;
}

export async function buildProductionPlan(input: ProductionDirectorInput): Promise<ProductionPlan> {
  const platform: TargetPlatform = input.platform ?? "tiktok";
  const platCfg = PLATFORM_DEFAULTS[platform] ?? PLATFORM_DEFAULTS.tiktok;
  const aspectRatio = input.aspectRatio && ASPECT_TO_SIZE[input.aspectRatio]
    ? input.aspectRatio
    : platCfg.aspectRatio;
  const recommendedSize = ASPECT_TO_SIZE[aspectRatio] ?? platCfg.size;
  const style = input.style ?? (platform === "youtube" ? "youtube-thumbnail" : platform === "instagram" ? "instagram-editorial" : "viral-tiktok");
  const sceneCount = Math.min(Math.max(input.sceneCount ?? 4, 1), 8);
  const totalDurationSec = Math.min(Math.max(input.durationSec ?? sceneCount * 5, 6), 90);
  const perSceneSec = Math.max(2, Math.round(totalDurationSec / sceneCount));
  const wanMode = input.mode ?? "i2v";
  const cleanTopic = input.topic.trim();
  const lang = input.language ?? "es";

  const hookSummary = lang === "en"
    ? `Immediate visual hook for ${cleanTopic} formatted in ${aspectRatio} for ${platform}.`
    : `Gancho visual inmediato para ${cleanTopic} en formato ${aspectRatio} optimizado para ${platform}.`;

  const scenes: CameraScenePlan[] = [];
  for (let i = 0; i < sceneCount; i++) {
    const beat = BEATS[Math.min(i, BEATS.length - 1)];
    const shot = CAMERA_SHOTS[i % CAMERA_SHOTS.length];
    const movement = CAMERA_MOVEMENTS[i % CAMERA_MOVEMENTS.length];
    const lighting = LIGHTING_PRESETS[i % LIGHTING_PRESETS.length];
    const narration = buildNarration(cleanTopic, i, sceneCount, beat, lang);

    const subjectAction = `active ${beat} sequence featuring ${cleanTopic}, clear subject separation, natural physics`;
    const imagePrompt = `${style}, ${shot}, ${lighting}, ${subjectAction}, sharp focus, high production value, aspect ${aspectRatio}`;
    const motionPrompt = `${movement}, ${subjectAction}, coherent motion across ${perSceneSec}s`;

    const scene: CameraScenePlan = {
      sceneNumber: i + 1,
      beat,
      durationSec: perSceneSec,
      narration,
      cameraShot: shot,
      cameraMovement: movement,
      lighting,
      subjectAction,
      imagePrompt,
      motionPrompt,
      wanMode,
    };

    if (input.generateImages) {
      try {
        const gen = await runImageGeneration({
          prompt: imagePrompt,
          aspect_ratio: aspectRatio,
          style,
          n: 1,
          response_format: "b64_json",
        });
        if (gen.images[0]) {
          const stored = storeImage(gen.images[0], gen.mimeType, {
            platform: gen.routedPlatform,
            modelId: gen.routedModel,
            publicBase: input.publicBase,
          });
          scene.imageUrl = stored.url;
          scene.routedVia = `${gen.routedPlatform}/${gen.routedModel}`;
        }
      } catch {
        // Si falla la generación de una escena, el plan de cámara sigue íntegro
      }
    }

    scenes.push(scene);
  }

  const fullScript = scenes
    .map((s) => `[Escena ${s.sceneNumber} · ${s.beat.toUpperCase()} · ${s.durationSec}s] ${s.narration}`)
    .join("\n");

  const recommendedTask =
    wanMode === "t2v" ? "t2v-A14B" :
    wanMode === "s2v" ? "s2v-14B" :
    wanMode === "animate" ? "animate-14B" : "i2v-A14B";

  return {
    title: `Director Plan: ${cleanTopic.slice(0, 64)}`,
    platform,
    aspectRatio,
    recommendedSize,
    style,
    totalDurationSec: scenes.reduce((acc, s) => acc + s.durationSec, 0),
    hookSummary,
    fullScript,
    scenes,
    wanExportManifest: {
      engine: "wan2.2",
      recommendedTask,
      aspectRatio,
      fps: platCfg.fps,
      scenes: scenes.map((s) => ({
        scene: s.sceneNumber,
        task: recommendedTask,
        prompt: s.imagePrompt,
        motion: s.motionPrompt,
        durationSec: s.durationSec,
      })),
    },
  };
}
