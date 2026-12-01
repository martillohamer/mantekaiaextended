import { z } from 'zod';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runImageGeneration } from './runImageGeneration.js';
import { runAudioSpeech } from './runAudioSpeech.js';
import { runAudioMusic } from './runAudioMusic.js';

const execFileAsync = promisify(execFile);

export const videoStudioSchema = z.object({
  script: z.string().trim().min(10).max(8000),
  title: z.string().trim().max(120).optional(),
  tier: z.enum(['amateur', 'normal', 'profesional']).default('normal'),
  music_genre: z.string().trim().max(80).default('Banda sonora'),
  music_prompt: z.string().trim().max(1000).optional(),
  aspect_ratio: z.enum(['16:9', '9:16', '1:1']).default('16:9'),
  voice: z.enum(['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer']).default('onyx'),
  speech_rate: z.number().min(0.7).max(1.4).default(1.0),
  music_volume: z.number().min(0.05).max(0.6).default(0.22),
  burn_subtitles: z.boolean().default(true),
  enable_ducking: z.boolean().default(true),
  images: z.array(z.string()).max(12).optional(),
});

export type VideoStudioInput = z.infer<typeof videoStudioSchema>;

function splitScriptIntoScenes(script: string): string[] {
  const paragraphs = script
    .split(/\n\s*\n+/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  if (paragraphs.length >= 2) return paragraphs.slice(0, 8);

  const sentences = script
    .replace(/\s+/g, ' ')
    .trim()
    .match(/[^.!?]+[.!?]+(?:\s|$)/g)
    ?.map((s) => s.trim())
    .filter(Boolean) || [script.trim()];

  const chunks: string[] = [];
  for (let i = 0; i < sentences.length; i += 2) {
    chunks.push(sentences.slice(i, i + 2).join(' '));
  }
  return chunks.slice(0, 8);
}

function decodeBase64DataUrl(raw: string): Buffer | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const idx = trimmed.indexOf(',');
  const base64 = idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
  const buf = Buffer.from(base64, 'base64');
  return buf.length > 0 ? buf : null;
}

function formatSrtTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const hours = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const millis = Math.floor((clamped - Math.floor(clamped)) * 1000);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${pad(hours)}:${pad(mins)}:${pad(secs)},${pad(millis, 3)}`;
}

async function probeDurationSec(filePath: string, fallbackSec: number): Promise<number> {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      filePath,
    ], { maxBuffer: FFMPEG_MAX_BUFFER });
    const val = Number(stdout.trim());
    return Number.isFinite(val) && val > 1 ? val : fallbackSec;
  } catch {
    return fallbackSec;
  }
}

const FFMPEG_MAX_BUFFER = 50 * 1024 * 1024;

async function runFfmpeg(args: string[]): Promise<void> {
  await execFileAsync('ffmpeg', args, { maxBuffer: FFMPEG_MAX_BUFFER });
}

function escapeSubtitlesPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function resolveVideoDimensions(
  aspectRatio: '16:9' | '9:16' | '1:1',
  tier: 'amateur' | 'normal' | 'profesional'
): { width: number; height: number; fontSize: number; marginV: number } {
  const scale = tier === 'amateur' ? 0.75 : 1;
  if (aspectRatio === '9:16') {
    return {
      width: Math.round(720 * scale),
      height: Math.round(1280 * scale),
      fontSize: Math.round(18 * scale),
      marginV: Math.round(64 * scale),
    };
  }
  if (aspectRatio === '1:1') {
    return {
      width: Math.round(1080 * scale),
      height: Math.round(1080 * scale),
      fontSize: Math.round(19 * scale),
      marginV: Math.round(42 * scale),
    };
  }
  return {
    width: tier === 'amateur' ? 960 : 1280,
    height: tier === 'amateur' ? 540 : 720,
    fontSize: tier === 'amateur' ? 16 : 20,
    marginV: tier === 'amateur' ? 22 : 28,
  };
}

export async function runVideoStudio(input: VideoStudioInput): Promise<{
  video: Buffer;
  routedModel: string;
  sceneCount: number;
  durationSec: number;
}> {
  const scenes = splitScriptIntoScenes(input.script);
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'manteka-video-studio-'));

  try {
    const sceneImagePaths: string[] = [];
    const providedImages = input.images || [];

    for (let i = 0; i < scenes.length; i++) {
      const imgPath = path.join(tmpDir, `scene_${i + 1}.png`);
      const providedBuf = providedImages[i] ? decodeBase64DataUrl(providedImages[i]) : null;

      if (providedBuf) {
        await fs.writeFile(imgPath, providedBuf);
      } else {
        try {
          const gen = await runImageGeneration({
            prompt: `Escena documental histórica cinematográfica, alta definición, composición dramática: ${scenes[i]}`,
            n: 1,
            size: '1024x768',
            quality: input.tier === 'profesional' ? 'hd' : 'standard',
          });
          await fs.writeFile(imgPath, gen.images[0]);
        } catch {
          await runFfmpeg([
            '-y',
            '-f',
            'lavfi',
            '-i',
            'color=c=0x111622:s=1280x720:d=1',
            '-frames:v',
            '1',
            imgPath,
          ]);
        }
      }
      sceneImagePaths.push(imgPath);
    }

    const voicePath = path.join(tmpDir, 'voice.mp3');
    const fullNarration = scenes.join(' ');
    const fallbackSec = Math.min(
      300,
      Math.max(8, Math.round((fullNarration.split(/\s+/).length / 2.3) / Math.max(0.7, input.speech_rate)))
    );

    try {
      const voiceRes = await runAudioSpeech({
        input: fullNarration,
        voice: input.voice,
        response_format: 'mp3',
        speed: input.speech_rate,
      });
      await fs.writeFile(voicePath, voiceRes.audio);
    } catch {
      await runFfmpeg([
        '-y',
        '-f',
        'lavfi',
        '-i',
        `anullsrc=r=44100:cl=mono`,
        '-t',
        String(fallbackSec),
        '-c:a',
        'libmp3lame',
        '-b:a',
        '128k',
        voicePath,
      ]);
    }

    const estimatedTotalSec = Math.min(
      300,
      Math.max(12, Math.round(scenes.join(' ').split(/\s+/).length / 2.4))
    );
    const totalDuration = await probeDurationSec(voicePath, estimatedTotalSec);

    const musicPrompt =
      input.music_prompt?.trim() ||
      `Base musical ${input.music_genre} para acompañar narración documental: ${input.title || scenes[0]}`;

    const musicRes = await runAudioMusic({
      prompt: musicPrompt,
      tier: input.tier,
      mode: 'text-to-music',
      genre: input.music_genre,
      variation_strength: 0.65,
      duration_sec: Math.min(300, Math.max(10, Math.ceil(totalDuration + 2))),
    });
    const musicExt = musicRes.extension || 'mp3';
    const musicPath = path.join(tmpDir, `music.${musicExt}`);
    await fs.writeFile(musicPath, musicRes.audio);

    const sceneDur = totalDuration / scenes.length;
    const clipPaths: string[] = [];
    const fps = input.tier === 'profesional' ? 30 : 24;
    const { width, height, fontSize, marginV } = resolveVideoDimensions(input.aspect_ratio, input.tier);

    for (let i = 0; i < sceneImagePaths.length; i++) {
      const clipPath = path.join(tmpDir, `clip_${i + 1}.mp4`);
      const totalFrames = Math.max(24, Math.ceil(sceneDur * fps));
      const zoomExpr =
        i % 2 === 0
          ? `min(zoom+0.0008,1.14)`
          : `if(lte(zoom,1.0),1.14,max(1.0,zoom-0.0008))`;
      const preW = height >= 1280 ? width : width * 2;
      const preH = height >= 1280 ? height : height * 2;
      const vf = [
        `scale=${preW}:${preH}:force_original_aspect_ratio=decrease`,
        `pad=${preW}:${preH}:(ow-iw)/2:(oh-ih)/2:color=black`,
        `zoompan=z='${zoomExpr}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=${width}x${height}:fps=${fps}`,
        `setsar=1`,
        `fade=t=in:st=0:d=0.4,fade=t=out:st=${Math.max(0.5, sceneDur - 0.4)}:d=0.4`,
      ].join(',');

      await runFfmpeg([
        '-y',
        '-loop',
        '1',
        '-i',
        sceneImagePaths[i],
        '-t',
        sceneDur.toFixed(3),
        '-vf',
        vf,
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-preset',
        input.tier === 'profesional' ? 'medium' : 'veryfast',
        '-crf',
        input.tier === 'profesional' ? '20' : '24',
        clipPath,
      ]);
      clipPaths.push(clipPath);
    }

    const concatListPath = path.join(tmpDir, 'clips.txt');
    await fs.writeFile(
      concatListPath,
      clipPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'),
      'utf8'
    );

    const silentVideoPath = path.join(tmpDir, 'video_silent.mp4');
    await runFfmpeg([
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      concatListPath,
      '-c:v',
      'copy',
      silentVideoPath,
    ]);

    const srtPath = path.join(tmpDir, 'subtitles.srt');
    if (input.burn_subtitles) {
      const srtLines = scenes.map((text, idx) => {
        const start = idx * sceneDur;
        const end = Math.min(totalDuration, (idx + 1) * sceneDur);
        const wrapped = text.replace(/(.{44,}?)\s+/g, '$1\n');
        return `${idx + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${wrapped}\n`;
      });
      await fs.writeFile(srtPath, srtLines.join('\n'), 'utf8');
    }

    const mixedAudioPath = path.join(tmpDir, 'mixed_audio.m4a');
    const baseMusVol = input.music_volume.toFixed(3);
    if (input.enable_ducking) {
      const filterComplex = [
        `[1:a]aresample=44100,volume=${baseMusVol},asplit=2[mus_main][mus_sc]`,
        `[0:a]aresample=44100,volume=1.15[voice]`,
        `[mus_main][voice]sidechaincompress=threshold=0.035:ratio=6:attack=25:release=260:makeup=1[ducked_mus]`,
        `[ducked_mus][voice]amix=inputs=2:duration=first:dropout_transition=2[outa]`,
      ].join(';');

      await runFfmpeg([
        '-y',
        '-i',
        voicePath,
        '-i',
        musicPath,
        '-filter_complex',
        filterComplex,
        '-map',
        '[outa]',
        '-c:a',
        'aac',
        '-b:a',
        input.tier === 'profesional' ? '192k' : '128k',
        mixedAudioPath,
      ]);
    } else {
      const filterComplex = [
        `[1:a]aresample=44100,volume=${baseMusVol}[mus]`,
        `[0:a]aresample=44100,volume=1.1[voice]`,
        `[mus][voice]amix=inputs=2:duration=first:dropout_transition=2[outa]`,
      ].join(';');

      await runFfmpeg([
        '-y',
        '-i',
        voicePath,
        '-i',
        musicPath,
        '-filter_complex',
        filterComplex,
        '-map',
        '[outa]',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        mixedAudioPath,
      ]);
    }

    const finalVideoPath = path.join(tmpDir, 'final_studio.mp4');
    const ffmpegArgs = ['-y', '-i', silentVideoPath, '-i', mixedAudioPath];

    if (input.burn_subtitles) {
      const escaped = escapeSubtitlesPath(srtPath);
      ffmpegArgs.push(
        '-vf',
        `subtitles='${escaped}':force_style='FontName=Sans,FontSize=${fontSize},PrimaryColour=&H00FFFFFF,OutlineColour=&H80000000,BorderStyle=3,Outline=2,Shadow=1,MarginV=${marginV}'`
      );
    }

    ffmpegArgs.push(
      '-map',
      '0:v:0',
      '-map',
      '1:a:0',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-preset',
      input.tier === 'profesional' ? 'medium' : 'veryfast',
      '-crf',
      input.tier === 'profesional' ? '20' : '23',
      '-c:a',
      'aac',
      '-b:a',
      input.tier === 'profesional' ? '192k' : '128k',
      '-movflags',
      '+faststart',
      '-shortest',
      finalVideoPath
    );

    await runFfmpeg(ffmpegArgs);
    const video = await fs.readFile(finalVideoPath);

    return {
      video,
      routedModel: `manteka-video-studio-${input.tier}`,
      sceneCount: scenes.length,
      durationSec: Number(totalDuration.toFixed(1)),
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
