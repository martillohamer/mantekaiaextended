import { z } from 'zod';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const execFileAsync = promisify(execFile);

export const audioMusicSchema = z.object({
  prompt: z.string().trim().min(1).max(2000),
  tier: z.enum(['amateur', 'normal', 'profesional']).default('normal'),
  mode: z.enum(['text-to-music', 'reinterpret', 'dj-remix']).default('text-to-music'),
  duration_sec: z.number().min(4).max(120).optional(),
  bpm: z.number().min(60).max(190).optional(),
  camelot: z.string().trim().max(12).optional(),
  audio: z.string().optional(), // data:audio/...;base64,... or data:audio/midi;base64,... or base64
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

function defaultDurationForTier(tier: AudioMusicInput['tier']): number {
  if (tier === 'amateur') return 10;
  if (tier === 'profesional') return 25;
  return 18;
}

function defaultBpmForPrompt(prompt: string, explicitBpm?: number): number {
  if (explicitBpm) return explicitBpm;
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

async function synthesizeLocalStudioTrack(input: AudioMusicInput): Promise<AudioMusicResult> {
  const duration = input.duration_sec ?? defaultDurationForTier(input.tier);
  const bpm = defaultBpmForPrompt(input.prompt, input.bpm);
  const rootHz =
    (input.camelot && CAMELOT_ROOT_HZ[input.camelot.toUpperCase()]) ||
    110 + ((Buffer.from(input.prompt).reduce((a, b) => a + b, 0) % 9) * 11);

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
      const { stdout } = await execFileAsync('python3', ['-c', pyScript, midPath]);
      const parts = stdout.trim().split(':');
      const parsedHz = Number(parts[0]);
      if (Number.isFinite(parsedHz) && parsedHz >= 55 && parsedHz <= 880) {
        midiHint = ` (MIDI ${parts[1] || 'notes'} -> ${parsedHz.toFixed(1)}Hz)`;
      }
    } catch {
      // Ignore MIDI parse fallback errors
    }
  }

  const beatSec = Math.max(0.25, 60 / bpm);
  const fifthHz = (rootHz * 1.498).toFixed(2);
  const octaveHz = (rootHz * 2).toFixed(2);

  // Build multi-layer harmonic pad + pulse + sub bass with ffmpeg lavfi
  const filterGraph = [
    `anoisesrc=d=${duration}:c=pink:a=0.035[noise]`,
    `sine=f=${rootHz.toFixed(2)}:d=${duration}[sub]`,
    `sine=f=${fifthHz}:d=${duration}[fifth]`,
    `sine=f=${octaveHz}:d=${duration}[oct]`,
    `[sub][fifth][oct][noise]amix=inputs=4:weights=0.45 0.25 0.20 0.10:normalize=0`,
    `tremolo=f=${(1 / beatSec).toFixed(2)}:d=0.45`,
    `lowpass=f=${input.tier === 'profesional' ? 4200 : input.tier === 'normal' ? 3000 : 2000}`,
    `afade=t=in:st=0:d=0.6,afade=t=out:st=${Math.max(0.5, duration - 1.2)}:d=1.2`,
    input.tier === 'profesional' ? `dynaudnorm=f=150:g=7` : `volume=0.85`,
  ].join(',');

  try {
    await execFileAsync('ffmpeg', ['-y', '-f', 'lavfi', '-i', filterGraph, rawWav]);
    const bitrate = input.tier === 'profesional' ? '320k' : input.tier === 'normal' ? '192k' : '128k';
    await execFileAsync('ffmpeg', ['-y', '-i', rawWav, '-codec:a', 'libmp3lame', '-b:a', bitrate, outMp3]);
    const audio = await fs.readFile(outMp3);
    return {
      audio,
      mimeType: 'audio/mpeg',
      extension: 'mp3',
      routedPlatform: 'local-studio',
      routedModel: `ffmpeg-synth-${input.tier}${midiHint}`,
      tier: input.tier,
      mode: input.mode,
    };
  } catch {
    // Minimal PCM WAV fallback if ffmpeg binary is not installed yet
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
      const env = Math.min(1, t / 0.4) * Math.min(1, Math.max(0, (duration - t) / 0.8));
      const pulse = 0.6 + 0.4 * Math.sin(2 * Math.PI * (bpm / 60) * t);
      const val =
        0.35 * Math.sin(2 * Math.PI * rootHz * t) +
        0.18 * Math.sin(2 * Math.PI * Number(fifthHz) * t);
      const sample = Math.max(-1, Math.min(1, val * pulse * env));
      wavBuf.writeInt16LE(Math.round(sample * 22000), 44 + i * 2);
    }

    return {
      audio: wavBuf,
      mimeType: 'audio/wav',
      extension: 'wav',
      routedPlatform: 'local-studio',
      routedModel: `pcm-fallback-${input.tier}${midiHint}`,
      tier: input.tier,
      mode: input.mode,
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function runAudioMusic(input: AudioMusicInput): Promise<AudioMusicResult> {
  const musicgenUrl = (process.env.MUSICGEN_URL || 'http://manteka-musicgen:8090/generate').trim();
  const duration = input.duration_sec ?? defaultDurationForTier(input.tier);
  const bpm = defaultBpmForPrompt(input.prompt, input.bpm);

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120_000);
    const resp = await fetch(musicgenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: input.prompt,
        tier: input.tier,
        mode: input.mode,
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
