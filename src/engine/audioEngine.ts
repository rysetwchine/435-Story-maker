import { CustomSfxAsset, MusicPresetId, SfxId, StoryProject } from '../types/story';
import { getTimeline, VoiceSegmentPlan } from './timeline';

interface MusicSchedule {
  bpm: number;
  notes: number[];
  bass: number[];
  type: OscillatorType;
  decay: number;
}

const MUSIC_SCHEDULES: Record<Exclude<MusicPresetId, 'none'>, MusicSchedule> = {
  morning_acoustic: {
    bpm: 112,
    notes: [523.25, 659.25, 783.99, 659.25, 587.33, 739.99, 880.0, 739.99, 493.88, 659.25, 783.99, 659.25, 523.25, 659.25, 783.99, 1046.5],
    bass: [130.81, 146.83, 123.47, 130.81],
    type: 'triangle',
    decay: 0.42,
  },
  playful_folk: {
    bpm: 126,
    notes: [392.0, 493.88, 587.33, 783.99, 659.25, 587.33, 493.88, 587.33, 440.0, 523.25, 659.25, 880.0, 783.99, 659.25, 587.33, 493.88],
    bass: [196.0, 146.83, 164.81, 196.0],
    type: 'triangle',
    decay: 0.25,
  },
  village_breeze: {
    bpm: 92,
    notes: [329.63, 440.0, 523.25, 659.25, 293.66, 392.0, 493.88, 587.33, 261.63, 329.63, 392.0, 523.25, 293.66, 349.23, 440.0, 523.25],
    bass: [110.0, 98.0, 130.81, 146.83],
    type: 'sine',
    decay: 0.65,
  },
  emotional_piano: {
    bpm: 78,
    notes: [261.63, 329.63, 392.0, 493.88, 220.0, 261.63, 329.63, 440.0, 174.61, 220.0, 261.63, 349.23, 196.0, 246.94, 293.66, 392.0],
    bass: [130.81, 110.0, 87.31, 98.0],
    type: 'sine',
    decay: 0.9,
  },
  night_lullaby: {
    bpm: 84,
    notes: [523.25, 659.25, 783.99, 987.77, 880.0, 783.99, 659.25, 523.25, 587.33, 659.25, 783.99, 659.25, 523.25, 392.0, 493.88, 523.25],
    bass: [130.81, 110.0, 146.83, 130.81],
    type: 'sine',
    decay: 0.75,
  },
};

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
}

/** Deterministic PRNG so exported SFX noise bursts are identical on every render. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One synthesized note of a built-in music preset (works on live and offline contexts). */
function schedulePresetMusic(
  ctx: BaseAudioContext,
  dest: AudioNode,
  cfg: MusicSchedule,
  startTime: number,
  step: number
): void {
  const noteFreq = cfg.notes[step % cfg.notes.length];

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = cfg.type;
  osc.frequency.setValueAtTime(noteFreq, startTime);
  gain.gain.setValueAtTime(0.001, startTime);
  gain.gain.linearRampToValueAtTime(0.16, startTime + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.001, startTime + cfg.decay);
  osc.connect(gain);
  gain.connect(dest);
  osc.start(startTime);
  osc.stop(startTime + cfg.decay + 0.05);

  if (step % 4 === 0) {
    const bassFreq = cfg.bass[Math.floor(step / 4) % cfg.bass.length];
    const bOsc = ctx.createOscillator();
    const bGain = ctx.createGain();
    bOsc.type = 'sine';
    bOsc.frequency.setValueAtTime(bassFreq, startTime);
    bGain.gain.setValueAtTime(0.001, startTime);
    bGain.gain.linearRampToValueAtTime(0.22, startTime + 0.04);
    bGain.gain.exponentialRampToValueAtTime(0.001, startTime + cfg.decay * 2.1);
    bOsc.connect(bGain);
    bGain.connect(dest);
    bOsc.start(startTime);
    bOsc.stop(startTime + cfg.decay * 2.2);
  }
}

function scheduleTone(
  ctx: BaseAudioContext,
  dest: AudioNode,
  startTime: number,
  freqStart: number,
  freqEnd: number,
  dur: number,
  type: OscillatorType,
  vol: number,
  delay = 0
): void {
  const t = startTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freqStart, t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t + dur);
  gain.gain.setValueAtTime(0.001, t);
  gain.gain.linearRampToValueAtTime(vol, t + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
  osc.connect(gain);
  gain.connect(dest);
  osc.start(t);
  osc.stop(t + dur + 0.03);
}

function scheduleNoiseBurst(
  ctx: BaseAudioContext,
  dest: AudioNode,
  startTime: number,
  dur: number,
  filterFreq: number,
  vol: number,
  delay = 0,
  rand: () => number = Math.random
): void {
  const bufferSize = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) data[i] = rand() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = filterFreq;
  filter.Q.value = 1.2;
  const gain = ctx.createGain();
  const t = startTime + delay;
  gain.gain.setValueAtTime(vol, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(dest);
  src.start(t);
}

/** Schedules a built-in SFX patch at `startTime` on the given destination bus. */
function scheduleBuiltInSfx(
  ctx: BaseAudioContext,
  dest: AudioNode,
  id: SfxId,
  startTime: number,
  rand?: () => number
): void {
  const tone = (
    freqStart: number,
    freqEnd: number,
    dur: number,
    type: OscillatorType,
    vol: number,
    delay = 0
  ) => scheduleTone(ctx, dest, startTime, freqStart, freqEnd, dur, type, vol, delay);

  const noiseBurst = (dur: number, filterFreq: number, vol: number, delay = 0) =>
    scheduleNoiseBurst(ctx, dest, startTime, dur, filterFreq, vol, delay, rand);

  switch (id) {
    case 'shovel_dig':
      noiseBurst(0.18, 420, 0.55, 0);
      tone(160, 75, 0.14, 'triangle', 0.4, 0);
      noiseBurst(0.14, 720, 0.3, 0.16);
      break;
    case 'footsteps':
      noiseBurst(0.08, 300, 0.35, 0);
      noiseBurst(0.08, 280, 0.3, 0.28);
      noiseBurst(0.08, 310, 0.32, 0.56);
      break;
    case 'birds':
      tone(2200, 2900, 0.11, 'sine', 0.16, 0);
      tone(2600, 2100, 0.1, 'sine', 0.14, 0.12);
      tone(2400, 3100, 0.12, 'sine', 0.16, 0.34);
      break;
    case 'rooster':
      tone(680, 1280, 0.25, 'sawtooth', 0.14, 0);
      tone(1280, 920, 0.38, 'sawtooth', 0.12, 0.25);
      break;
    case 'chime':
      tone(1046.5, 1046.5, 0.55, 'sine', 0.24, 0);
      tone(1318.5, 1318.5, 0.55, 'sine', 0.2, 0.08);
      tone(1568.0, 1568.0, 0.7, 'sine', 0.22, 0.16);
      break;
    case 'coin':
      tone(1318.5, 1760, 0.18, 'sine', 0.28, 0);
      tone(1760, 2093, 0.4, 'sine', 0.25, 0.08);
      break;
    case 'pop':
      tone(320, 820, 0.09, 'sine', 0.32, 0);
      break;
    case 'sigh':
      noiseBurst(0.55, 650, 0.2, 0);
      tone(320, 180, 0.45, 'sine', 0.08, 0.05);
      break;
    case 'gasp':
      noiseBurst(0.22, 1400, 0.26, 0);
      tone(420, 740, 0.16, 'sine', 0.14, 0);
      break;
    case 'applause':
      tone(523.25, 659.25, 0.2, 'triangle', 0.2, 0);
      tone(659.25, 783.99, 0.25, 'triangle', 0.2, 0.12);
      tone(783.99, 1046.5, 0.35, 'triangle', 0.22, 0.24);
      noiseBurst(0.45, 1200, 0.18, 0.1);
      break;
    case 'night_crickets':
      tone(4200, 4100, 0.05, 'sine', 0.06, 0);
      tone(4200, 4100, 0.05, 'sine', 0.06, 0.08);
      tone(4200, 4100, 0.05, 'sine', 0.06, 0.16);
      tone(4200, 4100, 0.05, 'sine', 0.06, 0.42);
      tone(4200, 4100, 0.05, 'sine', 0.06, 0.5);
      break;
    default:
      break;
  }
}

// ── Loudness normalisation: ITU-R BS.1770-4 (LUFS) + look-ahead limiter ─────

/** K-weighting filter coefficients (high shelf + high-pass) for any sample rate. */
function kWeightCoeffs(sr: number): { shelf: number[]; hp: number[] } {
  const f0 = 1681.974450955533;
  const G = 3.999843853973347;
  const Q = 0.7071752369554196;
  const K = Math.tan((Math.PI * f0) / sr);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  const a0 = 1 + K / Q + K * K;
  const shelf = [
    (Vh + (Vb * K) / Q + K * K) / a0,
    (2 * (K * K - Vh)) / a0,
    (Vh - (Vb * K) / Q + K * K) / a0,
    (2 * (K * K - 1)) / a0,
    (1 - K / Q + K * K) / a0,
  ];
  const f0p = 38.13547087602444;
  const Qp = 0.5003270373238773;
  const Kp = Math.tan((Math.PI * f0p) / sr);
  const a0p = 1 + Kp / Qp + Kp * Kp;
  const hp = [1 / a0p, -2 / a0p, 1 / a0p, (2 * (Kp * Kp - 1)) / a0p, (1 - Kp / Qp + Kp * Kp) / a0p];
  return { shelf, hp };
}

function biquad(input: Float32Array, c: number[]): Float32Array {
  const [b0, b1, b2, a1, a2] = c;
  const out = new Float32Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x0 = input[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    out[i] = y0;
  }
  return out;
}

/**
 * Integrated loudness in LUFS (BS.1770-4): K-weighting, 400 ms blocks with
 * 100 ms hop, -70 LUFS absolute gate and -10 LU relative gate.
 */
export function measureLufs(channels: Float32Array[], sampleRate: number): number {
  const nCh = channels.length;
  if (!nCh || !channels[0].length) return -70;
  const len = channels[0].length;
  const coeff = kWeightCoeffs(sampleRate);
  const filtered = channels.map((ch) => biquad(biquad(ch, coeff.shelf), coeff.hp));
  const blockLen = Math.max(1, Math.round(sampleRate * 0.4));
  const hop = Math.max(1, Math.round(sampleRate * 0.1));
  const powers: number[] = [];
  if (len < blockLen) {
    let sum = 0;
    for (let c = 0; c < nCh; c++) {
      const d = filtered[c];
      let acc = 0;
      for (let i = 0; i < len; i++) acc += d[i] * d[i];
      sum += acc / len;
    }
    powers.push(sum);
  } else {
    for (let start = 0; start + blockLen <= len; start += hop) {
      let sum = 0;
      for (let c = 0; c < nCh; c++) {
        const d = filtered[c];
        let acc = 0;
        for (let i = start, e = start + blockLen; i < e; i++) acc += d[i] * d[i];
        sum += acc / blockLen;
      }
      powers.push(sum);
    }
  }
  const absThr = Math.pow(10, (-70 + 0.691) / 10);
  const aboveAbs = powers.filter((p) => p > absThr);
  if (!aboveAbs.length) return -70;
  const meanAbs = aboveAbs.reduce((a, b) => a + b, 0) / aboveAbs.length;
  const relThr = meanAbs * 0.1; // -10 LU
  const gated = aboveAbs.filter((p) => p > relThr);
  const list = gated.length ? gated : aboveAbs;
  const mean = list.reduce((a, b) => a + b, 0) / list.length;
  return -0.691 + 10 * Math.log10(Math.max(mean, 1e-20));
}

function peakOf(channels: Float32Array[]): number {
  let peak = 0;
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) {
      const v = Math.abs(ch[i]);
      if (v > peak) peak = v;
    }
  }
  return peak;
}

/**
 * Stereo-linked look-ahead limiter: applies `gain` and keeps every sample at
 * or below `ceiling` (linear) with a 5 ms look-ahead and ~80 ms release.
 */
function applyGainAndLimit(
  src: Float32Array[],
  nCh: number,
  sr: number,
  gain: number,
  ceiling: number
): { channels: Float32Array[]; peak: number } {
  const len = src[0].length;
  const L = Math.max(1, Math.round(sr * 0.005));
  const relCoef = 1 - Math.exp(-1 / (sr * 0.08));

  // 1) desired gain per sample so no channel exceeds the ceiling
  const desired = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    let m = 0;
    for (let c = 0; c < nCh; c++) {
      const v = Math.abs(src[c][i]) * gain;
      if (v > m) m = v;
    }
    desired[i] = m > ceiling ? ceiling / m : 1;
  }

  // 2) sliding minimum over [i, i + L]
  const minAhead = new Float32Array(len);
  const deque = new Int32Array(len);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < len; i++) {
    while (tail > head && desired[deque[tail - 1]] >= desired[i]) tail--;
    deque[tail++] = i;
    const outIdx = i - L;
    if (outIdx >= 0) {
      while (deque[head] < outIdx) head++;
      minAhead[outIdx] = desired[deque[head]];
    }
  }
  // tail (no future samples): running minimum towards the end
  let running = 1;
  for (let i = len - 1; i >= 0 && i > len - 1 - L; i--) {
    running = Math.min(running, desired[i]);
    minAhead[i] = running;
  }

  // 3) attack ramp: box-average of the look-ahead minimum over L samples
  const ramp = new Float32Array(len);
  let sum = 0;
  for (let i = 0; i < len; i++) {
    sum += minAhead[i];
    if (i >= L) sum -= minAhead[i - L];
    ramp[i] = Math.min(1, sum / Math.min(i + 1, L));
  }

  // 4) release smoothing + apply
  const out: Float32Array[] = [];
  for (let c = 0; c < nCh; c++) out.push(new Float32Array(len));
  let gPrev = 1;
  let peak = 0;
  for (let i = 0; i < len; i++) {
    let g = ramp[i];
    // Instant attack (already pre-ramped by the look-ahead), smooth release.
    if (g >= gPrev) g = Math.min(g, gPrev + (1 - gPrev) * relCoef);
    gPrev = g;
    const gTot = gain * g;
    for (let c = 0; c < nCh; c++) {
      const v = src[c][i] * gTot;
      out[c][i] = v;
      const av = Math.abs(v);
      if (av > peak) peak = av;
    }
  }
  return { channels: out, peak };
}

export interface LoudnessResult {
  buffer: AudioBuffer;
  lufsBefore: number;
  lufs: number;
  peakDb: number;
  gainDb: number;
}

/** Normalises an AudioBuffer to target LUFS with a ceiling limiter. */
export function normalizeLoudness(
  buffer: AudioBuffer,
  { targetLufs = -14, ceilingDb = -1.5, maxPasses = 8 }: { targetLufs?: number; ceilingDb?: number; maxPasses?: number } = {}
): LoudnessResult {
  const sr = buffer.sampleRate;
  const nCh = Math.min(2, buffer.numberOfChannels);
  const src: Float32Array[] = [];
  for (let c = 0; c < nCh; c++) src.push(new Float32Array(buffer.getChannelData(c)));
  const lufsBefore = measureLufs(src, sr);
  const ceiling = Math.pow(10, ceilingDb / 20);
  let gainDb = Math.max(-40, Math.min(48, targetLufs - lufsBefore));
  let lufs = lufsBefore;
  let peak = 0;
  let out = src;
  for (let pass = 0; pass < maxPasses; pass++) {
    const res = applyGainAndLimit(src, nCh, sr, Math.pow(10, gainDb / 20), ceiling);
    out = res.channels;
    peak = res.peak;
    lufs = measureLufs(out, sr);
    const err = targetLufs - lufs;
    if (Math.abs(err) < 0.08) break;
    gainDb += err;
  }
  const outBuf = new AudioBuffer({
    length: src[0].length,
    numberOfChannels: buffer.numberOfChannels,
    sampleRate: sr,
  });
  for (let c = 0; c < nCh; c++) outBuf.getChannelData(c).set(out[c]);
  return {
    buffer: outBuf,
    lufsBefore,
    lufs,
    peakDb: 20 * Math.log10(Math.max(1e-9, peak)),
    gainDb,
  };
}

export interface OfflineMixOptions {
  project: StoryProject;
  /** Total timeline duration in seconds (video length). */
  durationSec: number;
  voiceUrl?: string | null;
  musicPresetId: MusicPresetId;
  customMusicUrl?: string | null;
  customSfx?: CustomSfxAsset[];
  musicVolume: number;
  sfxVolume: number;
  targetLufs?: number;
  ceilingDb?: number;
  /**
   * Voice slices placed on the timeline (from timeline.ts). Each segment maps a
   * span of the voice track to a span of the video timeline so scene pauses and
   * market pre-roll stay silent while speech lines up with the captions.
   * When empty/omitted the voice track starts at 0 (legacy behaviour).
   */
  voiceSegments?: VoiceSegmentPlan[] | null;
}

export type OfflineMixResult = LoudnessResult;

class StudioAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private voiceGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private voiceAnalyser: AnalyserNode | null = null;

  private musicTimer: number | null = null;
  private musicStep = 0;
  private currentPreset: MusicPresetId = 'morning_acoustic';
  private musicVol = 0.65;
  private sfxVol = 0.55;
  private isPlaying = false;

  private customMusicEl: HTMLAudioElement | null = null;
  private customMusicNode: MediaElementAudioSourceNode | null = null;
  private customMusicUrl: string | null = null;

  // Segmented Web Audio voice playback (buffers scheduled per timeline segment)
  private voiceUrl: string | null = null;
  private voiceBuffer: AudioBuffer | null = null;
  private voiceDecodeToken = 0;
  private voicePlan: VoiceSegmentPlan[] | null = null;
  private voiceSources: AudioBufferSourceNode[] = [];
  private playbackAnchorTimeline = 0;
  private playbackAnchorCtx = 0;

  private customSfxBuffers = new Map<string, AudioBuffer>();
  private analyserData = new Uint8Array(64);

  ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 1;
      this.masterGain.connect(this.ctx.destination);

      this.voiceGain = this.ctx.createGain();
      this.voiceGain.gain.value = 1;
      this.voiceAnalyser = this.ctx.createAnalyser();
      this.voiceAnalyser.fftSize = 128;
      this.voiceGain.connect(this.voiceAnalyser);
      this.voiceAnalyser.connect(this.masterGain);

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.musicVol * 0.45;
      this.musicGain.connect(this.masterGain);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxVol * 0.85;
      this.sfxGain.connect(this.masterGain);
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setMusicVolume(vol: number) {
    this.musicVol = Math.max(0, Math.min(1, vol));
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(this.musicVol * 0.45, this.ctx.currentTime, 0.04);
    }
  }

  setSfxVolume(vol: number) {
    this.sfxVol = Math.max(0, Math.min(1, vol));
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(this.sfxVol * 0.85, this.ctx.currentTime, 0.04);
    }
  }

  getVoiceLevel(fallbackSpeaking: boolean, timeSec: number): number {
    if (this.voiceBuffer) {
      // Only read the mouth level while a voice segment is actually sounding;
      // silent gaps (scene pauses, market pre-roll) keep the mouth closed.
      if (this.voiceAnalyser && this.isPlaying && this.voiceSources.length > 0) {
        this.voiceAnalyser.getByteFrequencyData(this.analyserData);
        let sum = 0;
        for (let i = 0; i < 24; i++) sum += this.analyserData[i];
        const norm = sum / (24 * 255);
        return Math.min(1, norm * 2.1);
      }
      return 0;
    }
    // Gentle animated cadence when previewing without uploaded voice track
    if (fallbackSpeaking) {
      return Math.max(0, Math.sin(timeSec * 14) * 0.45 + Math.sin(timeSec * 7.3) * 0.35 + 0.25);
    }
    return 0;
  }

  attachVoice(url: string | null) {
    if (this.voiceUrl === url) return;
    this.voiceUrl = url;
    this.voiceDecodeToken++;
    const token = this.voiceDecodeToken;
    this.stopVoiceSources();
    this.voiceBuffer = null;
    if (!url) return;

    const ctx = this.ensureContext();
    fetch(url)
      .then((res) => res.arrayBuffer())
      .then((arr) => ctx.decodeAudioData(arr))
      .then((buf) => {
        if (token !== this.voiceDecodeToken) return;
        this.voiceBuffer = buf;
        // If playback was already started while decoding, reschedule from now.
        if (this.isPlaying) {
          this.scheduleVoiceFrom(this.getEstimatedTimelineSec());
        }
      })
      .catch(() => {
        // Unsupported / unreadable audio: keep silent, the UI still shows the error elsewhere.
      });
  }

  /** Updates the voice slicing plan from the shared timeline (null/empty = play from 0). */
  setVoicePlan(segments: VoiceSegmentPlan[] | null | undefined) {
    this.voicePlan = segments && segments.length > 0 ? segments.map((s) => ({ ...s })) : null;
    if (this.isPlaying) {
      this.scheduleVoiceFrom(this.getEstimatedTimelineSec());
    }
  }

  private getEstimatedTimelineSec(): number {
    if (!this.ctx || !this.isPlaying) return this.playbackAnchorTimeline;
    return this.playbackAnchorTimeline + Math.max(0, this.ctx.currentTime - this.playbackAnchorCtx);
  }

  private stopVoiceSources() {
    for (const src of this.voiceSources) {
      try {
        src.onended = null;
        src.stop();
      } catch {
        // already stopped
      }
      try {
        src.disconnect();
      } catch {
        // ignore
      }
    }
    this.voiceSources = [];
  }

  /** Schedules all voice segments that are at or after `timelineSec` on the live context. */
  private scheduleVoiceFrom(timelineSec: number) {
    this.stopVoiceSources();
    const buf = this.voiceBuffer;
    const ctx = this.ctx;
    if (!buf || !ctx || !this.voiceGain || !this.isPlaying) return;

    const plan: VoiceSegmentPlan[] =
      this.voicePlan && this.voicePlan.length > 0
        ? this.voicePlan
        : [
            {
              timelineStartSec: 0,
              timelineEndSec: buf.duration,
              voiceStartSec: 0,
              voiceDurSec: buf.duration,
            },
          ];
    const base = ctx.currentTime + 0.04;
    const t0 = Math.max(0, timelineSec);
    for (const seg of plan) {
      if (seg.timelineEndSec <= t0 + 0.005) continue;
      const into = Math.max(0, t0 - seg.timelineStartSec);
      const when = base + Math.max(0, seg.timelineStartSec - t0);
      const offset = seg.voiceStartSec + into;
      const dur = Math.min(seg.voiceDurSec - into, buf.duration - offset);
      if (dur <= 0.02 || offset < 0 || offset >= buf.duration) continue;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.voiceGain);
      src.onended = () => {
        const idx = this.voiceSources.indexOf(src);
        if (idx >= 0) this.voiceSources.splice(idx, 1);
        try {
          src.disconnect();
        } catch {
          // ignore
        }
      };
      src.start(when, offset, dur);
      this.voiceSources.push(src);
    }
  }

  attachCustomMusic(url: string | null) {
    if (this.customMusicUrl === url) return;
    if (this.customMusicEl) {
      this.customMusicEl.pause();
      this.customMusicEl.src = '';
    }
    if (this.customMusicNode) {
      try {
        this.customMusicNode.disconnect();
      } catch {
        // ignore
      }
      this.customMusicNode = null;
    }
    this.customMusicUrl = url;
    if (!url) {
      this.customMusicEl = null;
      return;
    }

    const ctx = this.ensureContext();
    const el = new Audio(url);
    el.crossOrigin = 'anonymous';
    el.loop = true;
    el.preload = 'auto';
    const node = ctx.createMediaElementSource(el);
    node.connect(this.musicGain!);
    this.customMusicEl = el;
    this.customMusicNode = node;
  }

  setMusicPreset(preset: MusicPresetId) {
    this.currentPreset = preset;
    if (this.isPlaying) {
      this.stopMusicLoop();
      if (!this.customMusicEl && preset !== 'none') {
        this.startMusicLoop();
      }
    }
  }

  startPlayback(atTimeSec: number) {
    const ctx = this.ensureContext();
    this.isPlaying = true;
    this.playbackAnchorTimeline = atTimeSec;
    this.playbackAnchorCtx = ctx.currentTime;
    this.scheduleVoiceFrom(atTimeSec);

    if (this.customMusicEl) {
      this.customMusicEl.currentTime = atTimeSec % (this.customMusicEl.duration || 60);
      this.customMusicEl.play().catch(() => {});
    } else if (this.currentPreset !== 'none') {
      this.startMusicLoop();
    }
  }

  seek(timeSec: number) {
    if (!this.ctx) return;
    this.playbackAnchorTimeline = timeSec;
    this.playbackAnchorCtx = this.ctx.currentTime;
    if (this.isPlaying) {
      this.scheduleVoiceFrom(timeSec);
    }
  }

  stopPlayback() {
    this.isPlaying = false;
    this.stopMusicLoop();
    this.stopVoiceSources();
    if (this.customMusicEl) {
      this.customMusicEl.pause();
    }
  }

  private stopMusicLoop() {
    if (this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }

  private startMusicLoop() {
    this.stopMusicLoop();
    this.musicStep = 0;

    const cfg = MUSIC_SCHEDULES[this.currentPreset === 'none' ? 'morning_acoustic' : this.currentPreset];
    const stepMs = (60 / cfg.bpm / 2) * 1000;

    const triggerNote = () => {
      if (!this.isPlaying || !this.ctx || !this.musicGain || this.currentPreset === 'none') return;
      schedulePresetMusic(this.ctx, this.musicGain, cfg, this.ctx.currentTime, this.musicStep);
      this.musicStep += 1;
    };

    triggerNote();
    this.musicTimer = window.setInterval(triggerNote, stepMs);
  }

  async playSfx(id: SfxId, customAssets: CustomSfxAsset[] = [], sceneText = '') {
    const ctx = this.ensureContext();
    if (!this.sfxGain) return;

    // Check custom keyword-triggered SFX first
    const lower = sceneText.toLowerCase();
    const matchedCustom = customAssets.find(
      (a) => a.keyword && lower.includes(a.keyword.toLowerCase().trim())
    );
    if (matchedCustom) {
      await this.playCustomSfxUrl(matchedCustom.url);
      return;
    }

    if (id === 'none') return;
    scheduleBuiltInSfx(ctx, this.sfxGain, id, ctx.currentTime);
  }

  async playCustomSfxUrl(url: string) {
    try {
      const ctx = this.ensureContext();
      if (!this.sfxGain) return;
      let buf = this.customSfxBuffers.get(url);
      if (!buf) {
        const res = await fetch(url);
        const arr = await res.arrayBuffer();
        buf = await ctx.decodeAudioData(arr);
        this.customSfxBuffers.set(url, buf);
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.sfxGain);
      src.start();
    } catch {
      // ignore invalid audio
    }
  }

  /**
   * Renders the complete voice + music + SFX mix offline at 48 kHz stereo,
   * mirroring the preview buses/volumes and per-scene SFX timing, then
   * normalises loudness to -14 LUFS with a -1.5 dB ceiling limiter.
   */
  async renderOfflineMix(options: OfflineMixOptions): Promise<OfflineMixResult> {
    if (typeof OfflineAudioContext === 'undefined') {
      throw new Error('Offline audio rendering is not supported in this browser.');
    }

    const sampleRate = 48000;
    const duration = Math.max(0.5, options.durationSec);
    const frames = Math.max(1, Math.ceil(duration * sampleRate));
    const oac = new OfflineAudioContext(2, frames, sampleRate);

    // Master chain: voice + music + SFX buses -> gentle glue compressor -> destination
    const master = oac.createGain();
    master.gain.value = 1;
    const comp = oac.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 18;
    comp.ratio.value = 3.5;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;
    master.connect(comp);
    comp.connect(oac.destination);

    const voiceBus = oac.createGain();
    voiceBus.gain.value = 1;
    voiceBus.connect(master);

    const musicBus = oac.createGain();
    musicBus.gain.value = clamp01(options.musicVolume) * 0.45;
    musicBus.connect(master);

    const sfxBus = oac.createGain();
    sfxBus.gain.value = clamp01(options.sfxVolume) * 0.85;
    sfxBus.connect(master);

    const decodeUrl = async (url: string): Promise<AudioBuffer | null> => {
      const cached = this.customSfxBuffers.get(url);
      if (cached) return cached;
      try {
        const res = await fetch(url);
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        const buf = await oac.decodeAudioData(arr);
        this.customSfxBuffers.set(url, buf);
        return buf;
      } catch {
        return null;
      }
    };

    // Voice track: sliced onto the timeline segments (same plan the preview plays),
    // or from 0 when no voice timing exists.
    if (options.voiceUrl) {
      const voiceBuffer = await decodeUrl(options.voiceUrl);
      if (voiceBuffer) {
        const plan =
          options.voiceSegments && options.voiceSegments.length > 0 ? options.voiceSegments : null;
        if (plan) {
          for (const seg of plan) {
            const vStart = Math.max(0, Math.min(voiceBuffer.duration, seg.voiceStartSec));
            const vDur = Math.min(seg.voiceDurSec, voiceBuffer.duration - vStart);
            const when = Math.max(0, seg.timelineStartSec);
            if (vDur <= 0.02 || when >= duration) continue;
            const playDur = Math.min(vDur, duration - when);
            const src = oac.createBufferSource();
            src.buffer = voiceBuffer;
            src.connect(voiceBus);
            src.start(when, vStart, playDur);
          }
        } else {
          const src = oac.createBufferSource();
          src.buffer = voiceBuffer;
          src.connect(voiceBus);
          src.start(0);
        }
      }
    }

    // Music: uploaded custom track loops gaplessly; otherwise schedule the preset notes
    const customMusicBuffer = options.customMusicUrl ? await decodeUrl(options.customMusicUrl) : null;
    if (customMusicBuffer) {
      const loopLen = customMusicBuffer.duration;
      if (loopLen > 0.05) {
        for (let k = 0; k * loopLen < duration; k++) {
          const src = oac.createBufferSource();
          src.buffer = customMusicBuffer;
          src.connect(musicBus);
          src.start(k * loopLen);
        }
      }
    } else if (!options.customMusicUrl && options.musicPresetId !== 'none') {
      const cfg = MUSIC_SCHEDULES[options.musicPresetId];
      const stepSec = 60 / cfg.bpm / 2;
      const stepCount = Math.ceil(duration / stepSec) + 1;
      for (let step = 0; step < stepCount; step++) {
        const t = step * stepSec;
        if (t >= duration) break;
        schedulePresetMusic(oac, musicBus, cfg, t, step);
      }
    }

    // Per-scene SFX at timeline scene start + sfxDelaySec (custom keyword SFX takes precedence)
    const customAssets = options.customSfx ?? [];
    const timeline = getTimeline(options.project);
    for (let i = 0; i < options.project.scenes.length; i++) {
      const scene = options.project.scenes[i];
      const delay = Math.max(0, scene.sfxDelaySec ?? 0.25);
      const sceneStart = timeline.scenes[i]?.startSec ?? 0;
      const eventTime = sceneStart + delay;

      const lower = `${scene.narration} ${scene.caption}`.toLowerCase();
      const matchedCustom = customAssets.find(
        (a) => a.keyword && lower.includes(a.keyword.toLowerCase().trim())
      );
      if (matchedCustom) {
        const buf = await decodeUrl(matchedCustom.url);
        if (buf) {
          const src = oac.createBufferSource();
          src.buffer = buf;
          src.connect(sfxBus);
          src.start(eventTime);
        }
        continue;
      }

      if (scene.sfx !== 'none') {
        scheduleBuiltInSfx(oac, sfxBus, scene.sfx, eventTime, mulberry32(1337 + i * 7919));
      }
    }

    // Gentle fade-in/out to avoid clicks at the very edges
    const fadeSec = Math.min(0.02, duration / 2);
    master.gain.setValueAtTime(0.0001, 0);
    master.gain.linearRampToValueAtTime(1, fadeSec);
    master.gain.setValueAtTime(1, Math.max(fadeSec, duration - fadeSec));
    master.gain.linearRampToValueAtTime(0.0001, duration);

    const rendered = await oac.startRendering();
    return normalizeLoudness(rendered, {
      targetLufs: options.targetLufs ?? -14,
      ceilingDb: options.ceilingDb ?? -1.5,
    });
  }
}

export const audioEngine = new StudioAudioEngine();
