// Frame-by-frame MP4 export for the 3D story studio.
// Renders every frame at 1080×1920 (the 720×1280 drawing + Three.js world
// scaled by 1.5) at 30 fps, mixes voice/music/SFX offline, then encodes
// H.264 (~10 Mbps) + AAC in the browser with WebCodecs and muxes with mp4-muxer.

import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { CustomSfxAsset, MusicPresetId, StoryProject } from '../types/story';
import { audioEngine } from './audioEngine';
import {
  EXPORT_HEIGHT,
  EXPORT_SCALE,
  EXPORT_WIDTH,
  getTotalDuration,
  renderFrame,
  setWorldRenderScale,
} from './sceneRenderer';
import { getTimeline } from './timeline';

export const EXPORT_FPS = 30;
export const EXPORT_VIDEO_BITRATE = 10_000_000; // ~10 Mbps H.264
export const EXPORT_AUDIO_BITRATE = 192_000; // AAC-LC stereo
const TARGET_LUFS = -14; // streaming-style loudness target
const CEILING_DB = -1.5; // limiter ceiling

export interface ExportMp4Options {
  project: StoryProject;
  voiceUrl?: string | null;
  musicPresetId: MusicPresetId;
  customMusicUrl?: string | null;
  customSfx?: CustomSfxAsset[];
  musicVolume: number;
  sfxVolume: number;
  onProgress?: (progress: number, label: string) => void;
}

export interface ExportMp4Result {
  blob: Blob;
  buffer: ArrayBuffer;
  duration: number;
  frames: number;
  width: number;
  height: number;
  videoCodec: string;
  audioCodec: string;
  sampleRate: number;
  lufs: number;
  lufsBefore: number;
  peakDb: number;
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number(v) || 0));
}

function waitForDequeue(encoder: VideoEncoder | AudioEncoder, timeoutMs = 60): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      encoder.removeEventListener('dequeue', finish);
      resolve();
    };
    encoder.addEventListener('dequeue', finish);
    setTimeout(finish, timeoutMs);
  });
}

async function pickVideoConfig(width: number, height: number): Promise<VideoEncoderConfig | null> {
  const codecs = ['avc1.64002a', 'avc1.4d002a', 'avc1.42002a', 'avc1.640028', 'avc1.4d0028', 'avc1.42001f'];
  for (const codec of codecs) {
    const config: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate: EXPORT_VIDEO_BITRATE,
      framerate: EXPORT_FPS,
      avc: { format: 'avc' },
    };
    try {
      const support = await VideoEncoder.isConfigSupported(config);
      if (support && support.supported) return config;
    } catch {
      // try next codec profile
    }
  }
  return null;
}

async function pickAudioConfig(sampleRate: number): Promise<AudioEncoderConfig | null> {
  const config: AudioEncoderConfig = {
    codec: 'mp4a.40.2', // AAC-LC
    sampleRate,
    numberOfChannels: 2,
    bitrate: EXPORT_AUDIO_BITRATE,
  };
  try {
    const support = await AudioEncoder.isConfigSupported(config);
    if (support && support.supported) return config;
  } catch {
    // unsupported
  }
  return null;
}

/** Same animated cadence the preview uses for character mouth/voice animation. */
function exportVoiceLevel(timeSec: number): number {
  return Math.max(0, Math.sin(timeSec * 14) * 0.45 + Math.sin(timeSec * 7.3) * 0.35 + 0.25);
}

export async function exportProjectMp4(options: ExportMp4Options): Promise<ExportMp4Result> {
  const { project } = options;
  const report = (progress: number, label: string) => {
    try {
      options.onProgress?.(clamp01(progress), label);
    } catch {
      // UI callback must not break export
    }
  };

  if (
    typeof VideoEncoder === 'undefined' ||
    typeof AudioEncoder === 'undefined' ||
    typeof VideoFrame === 'undefined' ||
    typeof AudioData === 'undefined'
  ) {
    throw new Error(
      'This browser does not support WebCodecs (H.264/AAC encoding). Please use a recent version of Chrome, Edge, or Safari.'
    );
  }
  if (!project.scenes.length) {
    throw new Error('Nothing to export — add at least one scene first.');
  }
  const timelineDuration = getTotalDuration(project);
  if (!(timelineDuration > 0)) {
    throw new Error('Nothing to export — the story has no duration.');
  }

  const width = EXPORT_WIDTH;
  const height = EXPORT_HEIGHT;
  const totalFrames = Math.max(1, Math.ceil(timelineDuration * EXPORT_FPS));
  const duration = totalFrames / EXPORT_FPS;

  // 1. Require H.264 video + AAC audio; show a clear error when either is missing
  report(0.02, 'Checking H.264 / AAC encoder support…');
  await tick();
  const videoConfig = await pickVideoConfig(width, height);
  if (!videoConfig) {
    throw new Error(
      'H.264 video encoding is not supported in this browser, so MP4 export is unavailable. Please use a recent version of Chrome or Edge.'
    );
  }
  const sampleRate = 48000;
  const audioConfig = await pickAudioConfig(sampleRate);
  if (!audioConfig) {
    throw new Error(
      'AAC audio encoding is not supported in this browser, so MP4 export is unavailable. Please use a recent version of Chrome or Edge.'
    );
  }

  // 2. Offline audio mixdown (48 kHz stereo) normalized to ~-14 LUFS with a ceiling limiter
  report(0.04, 'Mixing voice, music & SFX offline…');
  await tick();
  const timeline = getTimeline(project);
  const mixResult = await audioEngine.renderOfflineMix({
    project,
    durationSec: duration,
    voiceUrl: options.voiceUrl,
    voiceSegments: timeline.voiceSegments,
    musicPresetId: options.musicPresetId,
    customMusicUrl: options.customMusicUrl,
    customSfx: options.customSfx,
    musicVolume: options.musicVolume,
    sfxVolume: options.sfxVolume,
    targetLufs: TARGET_LUFS,
    ceilingDb: CEILING_DB,
  });
  const mix = mixResult.buffer;

  // 3. Muxer + encoders
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: 'avc', width, height, frameRate: EXPORT_FPS },
    audio: { codec: 'aac', numberOfChannels: 2, sampleRate },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });

  let encodeError: Error | null = null;
  const fail = (err: unknown) => {
    if (!encodeError) {
      encodeError = err instanceof Error ? err : new Error(String(err));
    }
  };

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      try {
        muxer.addVideoChunk(chunk, meta);
      } catch (err) {
        fail(err);
      }
    },
    error: (err) => fail(err),
  });
  const audioEncoder = new AudioEncoder({
    output: (chunk, meta) => {
      try {
        muxer.addAudioChunk(chunk, meta);
      } catch (err) {
        fail(err);
      }
    },
    error: (err) => fail(err),
  });

  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = width;
  exportCanvas.height = height;

  try {
    videoEncoder.configure(videoConfig);
    audioEncoder.configure(audioConfig);

    // 4. Encode the offline audio mix in 0.1 s AAC chunks
    report(0.05, 'Encoding AAC audio…');
    await tick();
    const CHANNELS = 2;
    const CHUNK_FRAMES = 4800;
    const ch0 = mix.getChannelData(0);
    const ch1 = mix.numberOfChannels > 1 ? mix.getChannelData(1) : ch0;
    for (let offset = 0; offset < mix.length; offset += CHUNK_FRAMES) {
      if (encodeError) break;
      const frames = Math.min(CHUNK_FRAMES, mix.length - offset);
      const data = new Float32Array(frames * CHANNELS);
      data.set(ch0.subarray(offset, offset + frames), 0);
      data.set(ch1.subarray(offset, offset + frames), frames);
      const audioData = new AudioData({
        format: 'f32-planar',
        sampleRate,
        numberOfFrames: frames,
        numberOfChannels: CHANNELS,
        timestamp: Math.round((offset / sampleRate) * 1e6),
        data,
      });
      try {
        audioEncoder.encode(audioData);
      } finally {
        audioData.close();
      }
      if (audioEncoder.encodeQueueSize > 16) await waitForDequeue(audioEncoder);
    }
    await audioEncoder.flush();
    if (encodeError) throw encodeError;

    // 5. Render every frame at 1080×1920 (720×1280 drawing × 1.5, incl. Three.js world)
    const ctx = exportCanvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Could not create the 2D export canvas.');
    const frameDuration = Math.round(1_000_000 / EXPORT_FPS);
    const gop = EXPORT_FPS * 2;
    for (let i = 0; i < totalFrames; i++) {
      if (encodeError) throw encodeError;
      const t = i / EXPORT_FPS;
      renderFrame(ctx, project, t, exportVoiceLevel(t), EXPORT_SCALE);

      const frame = new VideoFrame(exportCanvas, {
        timestamp: Math.round((i * 1_000_000) / EXPORT_FPS),
        duration: frameDuration,
      });
      try {
        videoEncoder.encode(frame, { keyFrame: i % gop === 0 });
      } finally {
        frame.close();
      }

      if (videoEncoder.encodeQueueSize > 6) await waitForDequeue(videoEncoder, 30);
      if (i % 5 === 0 || i === totalFrames - 1) {
        report(0.08 + 0.9 * ((i + 1) / totalFrames), `Rendering 1080×1920 frame ${i + 1}/${totalFrames}…`);
      }
      await tick();
    }
    await videoEncoder.flush();
    if (encodeError) throw encodeError;

    // 6. Finalize MP4 (fast-start moov atom at the front)
    report(0.99, 'Writing MP4…');
    await tick();
    muxer.finalize();
    const buffer = muxer.target.buffer;
    report(1, 'Done');

    const blob = new Blob([buffer], { type: 'video/mp4' });
    return {
      blob,
      buffer,
      duration,
      frames: totalFrames,
      width,
      height,
      videoCodec: String(videoConfig.codec),
      audioCodec: String(audioConfig.codec),
      sampleRate,
      lufs: mixResult.lufs,
      lufsBefore: mixResult.lufsBefore,
      peakDb: mixResult.peakDb,
    };
  } finally {
    // Restore the 720×1280 preview renderer & release encoder/canvas resources
    for (const enc of [videoEncoder, audioEncoder]) {
      try {
        if (enc.state !== 'closed') enc.close();
      } catch {
        // ignore cleanup errors
      }
    }
    try {
      setWorldRenderScale(1);
    } catch {
      // ignore
    }
    exportCanvas.width = 0;
    exportCanvas.height = 0;
  }
}
