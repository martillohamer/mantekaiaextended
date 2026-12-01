import { z } from 'zod';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MUSIC_GENRES } from './musicGenres.js';

export { MUSIC_GENRES };

const execFileAsync = promisify(execFile);

export const audioMusicSchema = z.object({
  prompt: z.string().trim().min(1).max(2000),
  tier: z.enum(['amateur', 'normal', 'profesional']).default('normal'),
  mode: z.enum(['text-to-music', 'reinterpret', 'dj-remix', 'style-transform']).default('text-to-music'),
  genre: z.string().trim().max(80).optional(),
  target_genre: z.string().trim().max(80).optional(),
  duration_sec: z.number().min(5).max(300).optional(),
  bpm: z.number().min(50).max(200).optional(),
  camelot: z.string().trim().max(12).optional(),
  audio: z.string().optional(),
  variation_strength: z.number().min(0.1).max(1).default(0.65),
});

export type AudioMusicInput = z.infer<typeof audioMusicSchema>;

export interface AudioMusicResult {
  audio: Buffer;
  mimeType: string;
  extension: string;
  routedPlatform: string;
  routedModel: string;
  tier: string;
  mode: string;
}

const CAMELOT_ROOT_HZ: Record<string, number> = {
  '1A': 233.08, '1B': 277.18,
  '2A': 261.63, '2B': 311.13,
  '3A': 293.66, '3B': 349.23,
  '4A': 329.63, '4B': 392.00,
  '5A': 369.99, '5B': 440.00,
  '6A': 415.30, '6B': 493.88,
  '7A': 466.16, '7B': 261.63,
  '8A': 261.63, '8B': 293.66,
  '9A': 293.66, '9B': 329.63,
  '10A': 329.63, '10B': 392.00,
  '11A': 392.00, '11B': 440.00,
  '12A': 440.00, '12B': 246.94,
};

function genreBpmDefault(genre?: string): number | undefined {
  if (!genre) return undefined;
  const g = genre.toLowerCase();
  if (g.includes('drum and bass') || g.includes('jungle')) return 172;
  if (g.includes('psytrance') || g.includes('hardstyle')) return 145;
  if (g.includes('trance') || g.includes('eurodance')) return 138;
  if (g.includes('techno') || g.includes('tech house') || g.includes('house') || g.includes('disco') || g.includes('italo')) return 126;
  if (g.includes('deep house') || g.includes('afrobeats') || g.includes('reguetón') || g.includes('dembow') || g.includes('dancehall')) return 102;
  if (g.includes('hip hop') || g.includes('rap') || g.includes('trap') || g.includes('drill') || g.includes('lo-fi')) return 88;
  if (g.includes('bolero') || g.includes('bachata') || g.includes('ambient') || g.includes('chillout')) return 76;
  if (g.includes('marcha') || g.includes('himno') || g.includes('banda sonora') || g.includes('sinfónica')) return 104;
  return undefined;
}

function defaultDurationForTier(tier: AudioMusicInput['tier']): number {
  if (tier === 'amateur') return 20;
  if (tier === 'profesional') return 60;
  return 35;
}

function defaultBpmForPrompt(prompt: string, explicitBpm?: number, genre?: string): number {
  if (explicitBpm) return explicitBpm;
  const byGenre = genreBpmDefault(genre);
  if (byGenre) return byGenre;
  const p = prompt.toLowerCase();
  if (p.includes('techno') || p.includes('house') || p.includes('dj') || p.includes('club')) return 126;
  if (p.includes('trap') || p.includes('hip hop') || p.includes('boom bap')) return 92;
  if (p.includes('guerra') || p.includes('epico') || p.includes('épico') || p.includes('documental')) return 104;
  return 115;
}

function decodeInputBuffer(raw?: string): { buffer: Buffer; isMidi: boolean } | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  const isMidi =
    trimmed.startsWith('data:audio/midi') ||
    trimmed.startsWith('data:audio/mid') ||
    trimmed.toLowerCase().endsWith('.mid') ||
    trimmed.toLowerCase().endsWith('.midi');
  const commaIdx = trimmed.indexOf(',');
  const base64 = commaIdx >= 0 ? trimmed.slice(commaIdx + 1) : trimmed;
  return { buffer: Buffer.from(base64, 'base64'), isMidi };
}

function buildEffectivePrompt(input: AudioMusicInput): string {
  const activeStyle = input.target_genre || input.genre;
  const parts: string[] = [];
  if (input.mode === 'style-transform' && input.genre && input.target_genre) {
    parts.push(`Transformar estilo de ${input.genre} a ${input.target_genre}`);
  } else if (activeStyle) {
    parts.push(`Estilo ${activeStyle}`);
  }
  parts.push(input.prompt);
  if (input.bpm) parts.push(`${input.bpm} BPM`);
  if (input.camelot) parts.push(`clave Camelot ${input.camelot}`);
  return parts.join(' — ');
}

async function synthesizeLocalStudioTrack(input: AudioMusicInput): Promise<AudioMusicResult> {
  const activeGenre = input.target_genre || input.genre || '';
  const duration = input.duration_sec ?? defaultDurationForTier(input.tier);
  const bpm = defaultBpmForPrompt(input.prompt, input.bpm, activeGenre);
  const effectivePrompt = buildEffectivePrompt(input);

  const rootHz =
    (input.camelot && CAMELOT_ROOT_HZ[input.camelot.toUpperCase()]) ||
    110 + ((Buffer.from(effectivePrompt).reduce((a, b) => a + b, 0) % 9) * 11);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'manteka-music-'));
  const rawWav = path.join(tmpDir, 'raw.wav');
  const outMp3 = path.join(tmpDir, 'track.mp3');

  let midiHint = '';
  const decoded = decodeInputBuffer(input.audio);
  if (decoded?.isMidi) {
    const midPath = path.join(tmpDir, 'input.mid');
    await fs.writeFile(midPath, decoded.buffer);
    const pyScript = `
import sys
data = open(sys.argv[1], "rb").read()
notes = []
for i in range(len(data) - 2):
    status = data[i] & 0xF0
    if status in (0x90, 0x80):
        n = data[i+1] & 0x7F
        v = data[i+2] & 0x7F
        if status == 0x90 and v > 0 and 24 <= n <= 108:
            notes.append(n)
if notes:
    avg_n = sum(notes[:64]) / len(notes[:64])
    hz = 440.0 * (2.0 ** ((avg_n - 69.0) / 12.0))
    print(f"{hz:.2f}:{len(notes)}")
`;
    try {
      const { stdout } = await execFileAsync('python3', ['-c', pyScript, midPath], { maxBuffer: 50 * 1024 * 1024 });
      const parts = stdout.trim().split(':');
      const parsedHz = Number(parts[0]);
      if (Number.isFinite(parsedHz) && parsedHz >= 55 && parsedHz <= 880) {
        midiHint = ` (MIDI ${parts[1] || 'notes'} -> ${parsedHz.toFixed(1)}Hz)`;
      }
    } catch {
      // Ignore MIDI parse fallback errors
    }
  }

  const beatSec = Math.max(0.22, 60 / bpm);
  const fifthHz = (rootHz * 1.498).toFixed(2);
  const octaveHz = (rootHz * 2).toFixed(2);
  const lowpassHz =
    activeGenre.toLowerCase().includes('lo-fi') || activeGenre.toLowerCase().includes('ambient')
      ? 2100
      : input.tier === 'profesional'
      ? 4800
      : input.tier === 'normal'
      ? 3400
      : 2400;

  const filterGraph = [
    `anoisesrc=d=${duration}:c=pink:a=0.03[noise]`,
    `sine=f=${rootHz.toFixed(2)}:d=${duration}[sub]`,
    `sine=f=${fifthHz}:d=${duration}[fifth]`,
    `sine=f=${octaveHz}:d=${duration}[oct]`,
    `[sub][fifth][oct][noise]amix=inputs=4:weights=0.45 0.25 0.20 0.10:normalize=0`,
    `tremolo=f=${(1 / beatSec).toFixed(2)}:d=0.45`,
    `lowpass=f=${lowpassHz}`,
    `afade=t=in:st=0:d=1.0,afade=t=out:st=${Math.max(0.5, duration - 2.0)}:d=2.0`,
    input.tier === 'profesional' ? `dynaudnorm=f=150:g=7` : `volume=0.85`,
  ].join(',');

  const labelStyle = activeGenre ? ` [${activeGenre}]` : '';

  try {
    await execFileAsync('ffmpeg', ['-y', '-f', 'lavfi', '-i', filterGraph, rawWav], { maxBuffer: 50 * 1024 * 1024 });
    const bitrate = input.tier === 'profesional' ? '320k' : input.tier === 'normal' ? '192k' : '128k';
    await execFileAsync('ffmpeg', ['-y', '-i', rawWav, '-codec:a', 'libmp3lame', '-b:a', bitrate, outMp3], { maxBuffer: 50 * 1024 * 1024 });
    const audio = await fs.readFile(outMp3);
    return {
      audio,
      mimeType: 'audio/mpeg',
      extension: 'mp3',
      routedPlatform: 'local-studio',
      routedModel: `ffmpeg-synth-${input.tier}${labelStyle}${midiHint}`,
      tier: input.tier,
      mode: input.mode,
    };
  } catch {
    const sampleRate = 22050;
    const numSamples = Math.max(1, Math.floor(sampleRate * duration));
    const dataSize = numSamples * 2;
    const wavBuf = Buffer.alloc(44 + dataSize);
    wavBuf.write('RIFF', 0);
    wavBuf.writeUInt32LE(36 + dataSize, 4);
    wavBuf.write('WAVE', 8);
    wavBuf.write('fmt ', 12);
    wavBuf.writeUInt32LE(16, 16);
    wavBuf.writeUInt16LE(1, 20);
    wavBuf.writeUInt16LE(1, 22);
    wavBuf.writeUInt32LE(sampleRate, 24);
    wavBuf.writeUInt32LE(sampleRate * 2, 28);
    wavBuf.writeUInt16LE(2, 32);
    wavBuf.writeUInt16LE(16, 34);
    wavBuf.write('data', 36);
    wavBuf.writeUInt32LE(dataSize, 40);

    for (let i = 0; i < numSamples; i++) {
      const t = i / sampleRate;
      const env = Math.min(1, t / 0.8) * Math.min(1, Math.max(0, (duration - t) / 1.5));
      const sectionMod = 0.75 + 0.25 * Math.sin((2 * Math.PI * t) / Math.max(8, duration / 3));
      const pulse = 0.65 + 0.35 * Math.sin(2 * Math.PI * (bpm / 60) * t);
      const val =
        0.35 * Math.sin(2 * Math.PI * rootHz * t) +
        0.18 * Math.sin(2 * Math.PI * Number(fifthHz) * t);
      const sample = Math.max(-1, Math.min(1, val * pulse * sectionMod * env));
      wavBuf.writeInt16LE(Math.round(sample * 22000), 44 + i * 2);
    }

    return {
      audio: wavBuf,
      mimeType: 'audio/wav',
      extension: 'wav',
      routedPlatform: 'local-studio',
      routedModel: `pcm-fallback-${input.tier}${labelStyle}${midiHint}`,
      tier: input.tier,
      mode: input.mode,
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function runAudioMusic(input: AudioMusicInput): Promise<AudioMusicResult> {
  const musicgenUrl = (process.env.MUSICGEN_URL || 'http://manteka-musicgen:8090/generate').trim();
  const activeGenre = input.target_genre || input.genre || '';
  const duration = input.duration_sec ?? defaultDurationForTier(input.tier);
  const bpm = defaultBpmForPrompt(input.prompt, input.bpm, activeGenre);
  const effectivePrompt = buildEffectivePrompt(input);

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 180_000);
    const resp = await fetch(musicgenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: effectivePrompt,
        tier: input.tier,
        mode: input.mode,
        genre: input.genre,
        target_genre: input.target_genre,
        duration_sec: duration,
        bpm,
        camelot: input.camelot,
        audio: input.audio,
        variation_strength: input.variation_strength,
      }),
      signal: controller.signal,
    }).finally(() => clearTimeout(timeout));

    if (resp.ok) {
      const mimeType = resp.headers.get('content-type') || 'audio/mpeg';
      const arrBuf = await resp.arrayBuffer();
      const extension = mimeType.includes('wav') ? 'wav' : 'mp3';
      const modelName =
        resp.headers.get('x-music-model') ||
        (input.tier === 'profesional'
          ? 'musicgen-large-mastered'
          : input.tier === 'normal'
          ? 'musicgen-medium'
          : 'musicgen-small');
      return {
        audio: Buffer.from(arrBuf),
        mimeType,
        extension,
        routedPlatform: 'manteka-musicgen',
        routedModel: modelName,
        tier: input.tier,
        mode: input.mode,
      };
    }
  } catch {
    // Fallback to local synthesizer when MusicGen service isn't running yet
  }

  return synthesizeLocalStudioTrack(input);
}
