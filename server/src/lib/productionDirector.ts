import { runImageGeneration } from "./runImageGeneration.js";
import { storeImage } from "../services/imageStorage.js";
import { runChatCompletion, chatCompletionSchema } from "./runChatCompletion.js";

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
  model?: string;
}

export interface CameraScenePlan {
  sceneNumber: number;
  beat: "hook" | "development" | "climax" | "payoff";
  durationSec: number;
  narration: string;
  onScreenText: string;
  cameraShot: string;
  cameraMovement: string;
  lighting: string;
  subjectAction: string;
  imagePrompt: string;
  motionPrompt: string;
  negativePrompt: string;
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
  directedBy: "llm" | "fallback";
  modelUsed: string;
  fallbackReason?: string;
  visualAnchor: string;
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
      negativePrompt: string;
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

const DEFAULT_NEGATIVE =
  "blurry, low resolution, extra limbs, distorted face, watermark, text overlay, oversaturated neon mud, inconsistent subject, static lifeless frame";

const SHOT_SEQUENCE = [
  "extreme close-up to medium close-up at eye level, 50mm lens, shallow depth of field",
  "low-angle tracking medium-wide shot, 35mm anamorphic lens, leading lines",
  "dynamic over-the-shoulder or tight kinetic close-up, 35mm lens, crisp focus falloff",
  "elevated wide-to-medium reveal shot, 24mm lens, balanced composition with negative space",
];

const MOVEMENT_SEQUENCE = [
  "snappy push-in dolly with subtle micro-breathing motion and immediate visual reveal",
  "smooth lateral tracking movement matching subject momentum with layered depth parallax",
  "controlled whip-dolly or rapid arc movement peaking at the beat climax",
  "slow pull-back crane settle leaving a clean visual payoff frame",
];

const LIGHTING_SEQUENCE = [
  "crisp key light + warm rim separation against deep controlled shadow falloff",
  "motivated practical light sources + cool ambient fill + subtle atmospheric haze",
  "high-contrast sculpted side light with specular highlights and rich midtone separation",
  "golden-hour or studio wrap key light with clean contrast and cinematic color depth",
];

const BEATS: Array<"hook" | "development" | "climax" | "payoff"> = [
  "hook",
  "development",
  "climax",
  "payoff",
];

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : raw;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function tryLlmDirection(params: {
  topic: string;
  platform: TargetPlatform;
  aspectRatio: string;
  style: string;
  sceneCount: number;
  totalDurationSec: number;
  perSceneSec: number;
  lang: "es" | "en";
  model?: string;
}): Promise<{
  modelUsed: string;
  fallbackReason?: string;
  title?: string;
  visualAnchor?: string;
  hookSummary?: string;
  scenes?: Array<Partial<CameraScenePlan>>;
} | null> {
  const targetModel = params.model && params.model !== "auto" ? params.model : undefined;

  const systemPrompt = [
    "You are an award-winning film director and short-form audiovisual showrunner.",
    "Return ONLY valid JSON with keys: title, visualAnchor, hookSummary, scenes.",
    "Each item in scenes must have: sceneNumber, beat (hook|development|climax|payoff), durationSec, narration, onScreenText, cameraShot, cameraMovement, lighting, subjectAction, imagePrompt, motionPrompt, negativePrompt.",
    "Keep visual continuity across all scenes using visualAnchor (consistent subject, wardrobe/look, environment, and color palette).",
    "Write narration and onScreenText in " + (params.lang === "en" ? "English" : "Spanish") + ".",
    "Write imagePrompt and motionPrompt in vivid, concrete English cinematography terms suitable for image and Wan2.2 video models.",
    "Avoid cliché filler phrases; make every beat punchy and visually specific.",
  ].join(" ");

  const userPayload = JSON.stringify({
    topic: params.topic,
    platform: params.platform,
    aspectRatio: params.aspectRatio,
    style: params.style,
    sceneCount: params.sceneCount,
    totalDurationSec: params.totalDurationSec,
    perSceneSec: params.perSceneSec,
  });

  try {
    const reqPayload = chatCompletionSchema.parse({
      ...(targetModel ? { model: targetModel } : {}),
      temperature: 0.75,
      max_tokens: 2200,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPayload },
      ],
    });
    const result = await runChatCompletion(reqPayload);
    const content = result.response?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      return { modelUsed: "director-deterministic", fallbackReason: "empty_llm_content" };
    }
    const parsed = extractJsonObject(content);
    if (!parsed || !Array.isArray(parsed.scenes)) {
      return { modelUsed: "director-deterministic", fallbackReason: "invalid_llm_json" };
    }
    return {
      modelUsed: `${result.routedPlatform}/${result.routedModel}`,
      title: typeof parsed.title === "string" ? parsed.title : undefined,
      visualAnchor: typeof parsed.visualAnchor === "string" ? parsed.visualAnchor : undefined,
      hookSummary: typeof parsed.hookSummary === "string" ? parsed.hookSummary : undefined,
      scenes: parsed.scenes as Array<Partial<CameraScenePlan>>,
    };
  } catch (err: any) {
    return {
      modelUsed: "director-deterministic",
      fallbackReason: err?.message ? String(err.message).slice(0, 160) : "llm_routing_error",
    };
  }
}

function buildFallbackScene(args: {
  index: number;
  sceneCount: number;
  perSceneSec: number;
  topic: string;
  visualAnchor: string;
  style: string;
  aspectRatio: string;
  lang: "es" | "en";
  wanMode: "t2v" | "i2v" | "s2v" | "animate";
}): CameraScenePlan {
  const { index, sceneCount, perSceneSec, topic, visualAnchor, style, aspectRatio, lang, wanMode } = args;
  const beat = BEATS[Math.min(index, BEATS.length - 1)];
  const cameraShot = SHOT_SEQUENCE[index % SHOT_SEQUENCE.length];
  const cameraMovement = MOVEMENT_SEQUENCE[index % MOVEMENT_SEQUENCE.length];
  const lighting = LIGHTING_SEQUENCE[index % LIGHTING_SEQUENCE.length];

  const narration =
    lang === "en"
      ? index === 0
        ? `Most people miss this detail on ${topic}—watch how it shifts in three seconds.`
        : index === sceneCount - 1
          ? `That is the exact move for ${topic}: clean execution, sharp payoff, zero fluff.`
          : `Step ${index + 1} on ${topic}: lock the framing and let the motion carry the story.`
      : index === 0
        ? `La mayoría pasa por alto este detalle en ${topic}: fíjate cómo cambia la escena al instante.`
        : index === sceneCount - 1
          ? `Así se remata ${topic}: movimiento limpio, contraste marcado y un cierre que se queda grabado.`
          : `Corte ${index + 1} sobre ${topic}: ajustamos encuadre, ritmo y profundidad para subir la tensión.`;

  const onScreenText =
    lang === "en"
      ? index === 0
        ? "0–3s HOOK"
        : index === sceneCount - 1
          ? "FINAL PAYOFF"
          : `BEAT 0${index + 1}`
      : index === 0
        ? "GANCHO INICIAL"
        : index === sceneCount - 1
          ? "REMATE FINAL"
          : `PLANO 0${index + 1}`;

  const subjectAction = `${visualAnchor}, executing ${beat} action focused on ${topic}, crisp physical interaction and natural motion blur`;
  const imagePrompt = `${style} style, ${cameraShot}, ${lighting}, ${subjectAction}, rich film grain, tack-sharp focal plane, aspect ${aspectRatio}`;
  const motionPrompt = `${cameraMovement}, ${subjectAction}, seamless temporal continuity across ${perSceneSec} seconds`;

  return {
    sceneNumber: index + 1,
    beat,
    durationSec: perSceneSec,
    narration,
    onScreenText,
    cameraShot,
    cameraMovement,
    lighting,
    subjectAction,
    imagePrompt,
    motionPrompt,
    negativePrompt: DEFAULT_NEGATIVE,
    wanMode,
  };
}

export async function buildProductionPlan(input: ProductionDirectorInput): Promise<ProductionPlan> {
  const platform: TargetPlatform = input.platform ?? "tiktok";
  const platCfg = PLATFORM_DEFAULTS[platform] ?? PLATFORM_DEFAULTS.tiktok;
  const aspectRatio = input.aspectRatio && ASPECT_TO_SIZE[input.aspectRatio]
    ? input.aspectRatio
    : platCfg.aspectRatio;
  const recommendedSize = ASPECT_TO_SIZE[aspectRatio] ?? platCfg.size;
  const style =
    input.style ??
    (platform === "youtube"
      ? "cinematic-youtube"
      : platform === "instagram"
        ? "editorial-film"
        : platform === "cinema"
          ? "anamorphic-cinema"
          : "high-retention-viral");
  const sceneCount = Math.min(Math.max(input.sceneCount ?? 4, 1), 8);
  const totalDurationSec = Math.min(Math.max(input.durationSec ?? sceneCount * 5, 6), 90);
  const perSceneSec = Math.max(2, Math.round(totalDurationSec / sceneCount));
  const wanMode = input.mode ?? "i2v";
  const cleanTopic = input.topic.trim();
  const lang = input.language ?? "es";

  const defaultAnchor = `consistent lead subject and environment anchored to "${cleanTopic}", cohesive wardrobe and color grading`;

  const llmResult = await tryLlmDirection({
    topic: cleanTopic,
    platform,
    aspectRatio,
    style,
    sceneCount,
    totalDurationSec,
    perSceneSec,
    lang,
    model: input.model,
  });

  const hasLlmScenes = Boolean(llmResult?.scenes && llmResult.scenes.length > 0);
  const directedBy: "llm" | "fallback" = hasLlmScenes ? "llm" : "fallback";
  const modelUsed = hasLlmScenes ? llmResult!.modelUsed : "director-deterministic";
  const fallbackReason = hasLlmScenes ? undefined : llmResult?.fallbackReason;

  const visualAnchor =
    typeof llmResult?.visualAnchor === "string" && llmResult.visualAnchor.trim().length > 0
      ? llmResult.visualAnchor.trim()
      : defaultAnchor;

  const hookSummary =
    typeof llmResult?.hookSummary === "string" && llmResult.hookSummary.trim().length > 0
      ? llmResult.hookSummary.trim()
      : lang === "en"
        ? `High-retention opening on ${cleanTopic} framed for ${platform} (${aspectRatio}) with visual continuity.`
        : `Apertura de alto impacto sobre ${cleanTopic} en ${platform} (${aspectRatio}) con continuidad visual entre escenas.`;

  const scenes: CameraScenePlan[] = [];
  for (let i = 0; i < sceneCount; i++) {
    const fallback = buildFallbackScene({
      index: i,
      sceneCount,
      perSceneSec,
      topic: cleanTopic,
      visualAnchor,
      style,
      aspectRatio,
      lang,
      wanMode,
    });
    const raw = llmResult?.scenes?.[i];
    const beat =
      raw?.beat && ["hook", "development", "climax", "payoff"].includes(raw.beat)
        ? raw.beat
        : fallback.beat;

    const scene: CameraScenePlan = {
      sceneNumber: i + 1,
      beat,
      durationSec: typeof raw?.durationSec === "number" && raw.durationSec > 0 ? Math.round(raw.durationSec) : fallback.durationSec,
      narration: typeof raw?.narration === "string" && raw.narration.trim() ? raw.narration.trim() : fallback.narration,
      onScreenText: typeof raw?.onScreenText === "string" && raw.onScreenText.trim() ? raw.onScreenText.trim() : fallback.onScreenText,
      cameraShot: typeof raw?.cameraShot === "string" && raw.cameraShot.trim() ? raw.cameraShot.trim() : fallback.cameraShot,
      cameraMovement: typeof raw?.cameraMovement === "string" && raw.cameraMovement.trim() ? raw.cameraMovement.trim() : fallback.cameraMovement,
      lighting: typeof raw?.lighting === "string" && raw.lighting.trim() ? raw.lighting.trim() : fallback.lighting,
      subjectAction: typeof raw?.subjectAction === "string" && raw.subjectAction.trim() ? raw.subjectAction.trim() : fallback.subjectAction,
      imagePrompt:
        typeof raw?.imagePrompt === "string" && raw.imagePrompt.trim()
          ? `${raw.imagePrompt.trim()}, ${visualAnchor}`
          : fallback.imagePrompt,
      motionPrompt:
        typeof raw?.motionPrompt === "string" && raw.motionPrompt.trim()
          ? `${raw.motionPrompt.trim()}, ${visualAnchor}`
          : fallback.motionPrompt,
      negativePrompt:
        typeof raw?.negativePrompt === "string" && raw.negativePrompt.trim()
          ? raw.negativePrompt.trim()
          : fallback.negativePrompt,
      wanMode,
    };

    if (input.generateImages) {
      try {
        const gen = await runImageGeneration({
          prompt: scene.imagePrompt,
          negative_prompt: scene.negativePrompt,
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
        // Mantiene el plan de dirección intacto aunque falle un fotograma
      }
    }

    scenes.push(scene);
  }

  const fullScript = scenes
    .map((s) => `[Escena ${s.sceneNumber} · ${s.beat.toUpperCase()} · ${s.durationSec}s · ${s.onScreenText}] ${s.narration}`)
    .join("\n");

  const recommendedTask =
    wanMode === "t2v" ? "t2v-A14B" :
    wanMode === "s2v" ? "s2v-14B" :
    wanMode === "animate" ? "animate-14B" : "i2v-A14B";

  return {
    title:
      typeof llmResult?.title === "string" && llmResult.title.trim()
        ? llmResult.title.trim().slice(0, 80)
        : `Director Plan: ${cleanTopic.slice(0, 64)}`,
    platform,
    aspectRatio,
    recommendedSize,
    style,
    directedBy,
    modelUsed,
    ...(fallbackReason ? { fallbackReason } : {}),
    visualAnchor,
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
        negativePrompt: s.negativePrompt,
        durationSec: s.durationSec,
      })),
    },
  };
}
