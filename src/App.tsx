import { Loader2, Pause, Play, SlidersHorizontal } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MusicModal } from './components/MusicModal';
import { SceneEditorModal } from './components/SceneEditorModal';
import { SfxModal } from './components/SfxModal';
import { StoryModal } from './components/StoryModal';
import { StudioLogo } from './components/StudioLogo';
import { VoiceModal } from './components/VoiceModal';
import { DEFAULT_PROJECT, MUSIC_PRESETS } from './data/presets';
import { audioEngine } from './engine/audioEngine';
import { exportProjectMp4 } from './engine/exportMp4';
import { buildStoryProject } from './engine/parts';
import { normalizeStoryText } from './engine/storyText';
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  disposeThreeWorld,
  getActiveSceneAtTime,
  getSceneStartTime,
  renderFrame,
} from './engine/sceneRenderer';
import {
  alignProjectToVoice,
  getTimeline,
  getTimingSignature,
} from './engine/timeline';
import {
  CustomSfxAsset,
  MusicAsset,
  MusicPresetId,
  StoryDraft,
  StoryMeta,
  StoryPart,
  StoryProject,
  VoiceAsset,
  VoiceName,
} from './types/story';

interface StoryWorkspace {
  meta: StoryMeta;
  parts: StoryPart[];
  activeIndex: number;
}

const DEFAULT_VOICE_SETTINGS: { voiceName: VoiceName; style: string } = {
  voiceName: 'Puck',
  style: 'Warm, expressive animated storyteller with natural pacing',
};

const INITIAL_WORKSPACE: StoryWorkspace = {
  meta: {
    title: DEFAULT_PROJECT.title,
    language: DEFAULT_PROJECT.language,
    settingAnalysis: DEFAULT_PROJECT.settingAnalysis,
    character: DEFAULT_PROJECT.character,
  },
  parts: [
    {
      id: 'default-part-1',
      partLabel: DEFAULT_PROJECT.partLabel,
      text: DEFAULT_PROJECT.fullText,
      scenes: DEFAULT_PROJECT.scenes,
      voiceTiming: DEFAULT_PROJECT.voiceTiming ?? null,
      voice: null,
    },
  ],
  activeIndex: 0,
};

function formatTime(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = Math.floor(safe % 60);
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

function sliderBackground(value: number): string {
  const pct = Math.max(0, Math.min(100, value * 100));
  return `linear-gradient(to right, #f5b82e 0%, #f5b82e ${pct}%, #49505c ${pct}%, #49505c 100%)`;
}

async function blobUrlToBase64(url: string): Promise<{ base64: string; mimeType: string }> {
  const res = await fetch(url);
  const blob = await res.blob();
  const mimeType = blob.type || 'audio/wav';
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read audio file.'));
    reader.readAsDataURL(blob);
  });
  return { base64, mimeType };
}

export default function App() {
  const [workspace, setWorkspace] = useState<StoryWorkspace>(INITIAL_WORKSPACE);
  const [sourceText, setSourceText] = useState(DEFAULT_PROJECT.fullText);
  const [voiceSettings, setVoiceSettings] = useState(DEFAULT_VOICE_SETTINGS);
  const [currentTime, setCurrentTime] = useState(2.95);
  const [isPlaying, setIsPlaying] = useState(false);

  const [music, setMusic] = useState<MusicAsset>({ presetId: 'morning_acoustic' });
  const [musicVolume, setMusicVolume] = useState(0.62);
  const [sfxVolume, setSfxVolume] = useState(0.5);
  const [customSfx, setCustomSfx] = useState<CustomSfxAsset[]>([]);

  const [storyOpen, setStoryOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [musicOpen, setMusicOpen] = useState(false);
  const [sfxOpen, setSfxOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);

  const [isSyncing, setIsSyncing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [statusMessage, setStatusMessage] = useState('');

  const activeIndex = Math.min(workspace.activeIndex, Math.max(0, workspace.parts.length - 1));
  const activePart = workspace.parts[activeIndex];
  const partCount = workspace.parts.length;
  const isMultiPart = partCount > 1;
  const project = useMemo(
    () => buildStoryProject(workspace.meta, activePart, activeIndex, partCount),
    [workspace.meta, activePart, activeIndex, partCount]
  );
  const activeVoice = activePart?.voice ?? null;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number>(0);
  const lastDrawRef = useRef<number>(0);
  const timeRef = useRef<number>(currentTime);
  const projectRef = useRef<StoryProject>(project);
  const workspaceRef = useRef<StoryWorkspace>(workspace);
  const lastSfxSceneRef = useRef<number>(-1);
  const customSfxRef = useRef<CustomSfxAsset[]>(customSfx);
  const exportingRef = useRef<boolean>(false);
  const voiceAlignTokenRef = useRef(0);

  // Shared deterministic timeline: natural pacing, voice-timed pacing, market pre-roll.
  const timeline = useMemo(() => getTimeline(project), [project]);
  const totalDuration = timeline.durationSec;
  const totalDurationRef = useRef<number>(totalDuration);

  useEffect(() => {
    projectRef.current = project;
  }, [project]);

  useEffect(() => {
    workspaceRef.current = workspace;
  }, [workspace]);

  useEffect(() => {
    totalDurationRef.current = totalDuration;
    // Lengthen/shrink guard: if an edit made the video shorter, keep the playhead in range.
    if (timeRef.current > totalDuration) {
      timeRef.current = totalDuration;
      setCurrentTime(totalDuration);
    }
  }, [totalDuration]);

  useEffect(() => {
    customSfxRef.current = customSfx;
  }, [customSfx]);

  useEffect(() => {
    audioEngine.attachVoice(activeVoice?.url || null);
  }, [activeVoice]);

  useEffect(() => {
    audioEngine.setVoicePlan(timeline.voiceSegments);
  }, [timeline]);

  useEffect(() => {
    audioEngine.setMusicPreset(music.presetId);
    audioEngine.attachCustomMusic(music.customUrl || null);
  }, [music]);

  useEffect(() => {
    audioEngine.setMusicVolume(musicVolume);
  }, [musicVolume]);

  useEffect(() => {
    audioEngine.setSfxVolume(sfxVolume);
  }, [sfxVolume]);

  // Draw initial 3D scene immediately & clean up WebGL resources on unmount
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        renderFrame(ctx, projectRef.current, timeRef.current, 0);
      }
    }
    return () => {
      disposeThreeWorld();
    };
  }, []);

  const activeSceneInfo = useMemo(
    () => getActiveSceneAtTime(project, currentTime),
    [project, currentTime]
  );

  const drawAt = useCallback((t: number, speaking: boolean) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const level = audioEngine.getVoiceLevel(speaking, t);
    return renderFrame(ctx, projectRef.current, t, level);
  }, []);

  // Re-draw when project or scrubbed time changes while paused
  useEffect(() => {
    if (!isPlaying && !isExporting) {
      drawAt(currentTime, false);
    }
  }, [project, currentTime, isPlaying, isExporting, drawAt]);

  // Playback animation loop
  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (!exportingRef.current) {
        audioEngine.stopPlayback();
      }
      return;
    }

    lastFrameRef.current = performance.now();
    lastDrawRef.current = 0;
    lastSfxSceneRef.current = -1;
    audioEngine.startPlayback(timeRef.current);

    const UI_UPDATE_MS = 66; // ~15 Hz timeline readout is plenty for a slider
    const FRAME_MS = 1000 / 30; // the video is 30 fps, so redraw at most at 30 fps
    let lastUiPush = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastFrameRef.current) / 1000);
      lastFrameRef.current = now;

      // The rAF clock is the single source of truth while playing.
      // (React state must never flow back into timeRef, or late commits rewind playback.)
      let nextTime = timeRef.current + dt;
      const dur = totalDurationRef.current;
      if (nextTime >= dur) {
        timeRef.current = dur;
        setCurrentTime(dur);
        drawAt(dur, false);
        setIsPlaying(false);
        return;
      }

      timeRef.current = nextTime;

      // Redraw at video cadence (skip extra rAF frames on high-refresh displays)
      if (now - lastDrawRef.current >= FRAME_MS - 1) {
        lastDrawRef.current = now;
        const info = drawAt(nextTime, true);
        if (info && info.sceneIndex !== lastSfxSceneRef.current) {
          lastSfxSceneRef.current = info.sceneIndex;
          const delay = Math.max(0, info.scene.sfxDelaySec ?? 0.25);
          window.setTimeout(() => {
            audioEngine.playSfx(
              info.scene.sfx,
              customSfxRef.current,
              `${info.scene.narration} ${info.scene.caption}`
            );
          }, delay * 1000);
        }
      }

      // Throttle React updates so the heavy UI tree doesn't re-render every frame
      if (now - lastUiPush >= UI_UPDATE_MS) {
        lastUiPush = now;
        setCurrentTime(nextTime);
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      audioEngine.stopPlayback();
    };
  }, [isPlaying, drawAt]);

  const handleTogglePlay = () => {
    if (isExporting) return;
    if (isPlaying) {
      setIsPlaying(false);
      // Snap the UI clock to the exact playback position (state is only pushed at ~15 Hz)
      setCurrentTime(timeRef.current);
    } else {
      if (currentTime >= totalDuration - 0.1) {
        timeRef.current = 0;
        setCurrentTime(0);
      }
      setIsPlaying(true);
    }
  };

  const handleScrub = (nextVal: number) => {
    if (isExporting) return;
    const clamped = Math.max(0, Math.min(totalDuration, nextVal));
    timeRef.current = clamped;
    setCurrentTime(clamped);
    if (isPlaying) {
      audioEngine.seek(clamped);
      lastSfxSceneRef.current = -1;
    } else {
      drawAt(clamped, false);
    }
  };

  const handleJumpToScene = (idx: number) => {
    handleScrub(getSceneStartTime(project, idx) + 0.05);
  };

  // Applies an edit from the scene editor to the active part, keeping shared meta in sync.
  const handleUpdateProject = useCallback((updater: (prev: StoryProject) => StoryProject) => {
    setWorkspace((prev) => {
      const idx = Math.min(prev.activeIndex, Math.max(0, prev.parts.length - 1));
      const part = prev.parts[idx];
      if (!part) return prev;
      const current = buildStoryProject(prev.meta, part, idx, prev.parts.length);
      const next = updater(current);
      if (next === current) return prev;

      const multi = prev.parts.length > 1;
      const nextMeta: StoryMeta = {
        ...prev.meta,
        title: next.title,
        language: next.language,
        settingAnalysis: next.settingAnalysis,
        character: next.character,
      };
      const nextPart: StoryPart = {
        ...part,
        // Multi-part badges are automatic (PART 1, PART 2, ...) and shared metadata
        // (characters/title) lives in workspace.meta so edits apply to every part.
        partLabel: multi ? part.partLabel : next.partLabel,
        scenes: next.scenes,
        voiceTiming: next.voiceTiming ?? null,
      };
      const parts = prev.parts.slice();
      parts[idx] = nextPart;
      return { ...prev, meta: nextMeta, parts };
    });
  }, []);

  // Aligns captions to the voice audio (client-side analysis, no API key required).
  const realignToVoice = useCallback(
    async (
      target: StoryProject,
      asset: VoiceAsset,
      source: 'auto' | 'sync',
      partId: string
    ) => {
      const token = ++voiceAlignTokenRef.current;
      try {
        const timing = await alignProjectToVoice(target, asset.url, asset.durationSec, source);
        if (token !== voiceAlignTokenRef.current) return null;
        setWorkspace((prev) => {
          const idx = prev.parts.findIndex((part) => part.id === partId);
          if (idx < 0) return prev;
          const found = prev.parts[idx];
          if ((found.voice?.url || null) !== asset.url) return prev;
          const partProject = buildStoryProject(prev.meta, found, idx, prev.parts.length);
          if (getTimingSignature(partProject) !== timing.signature) return prev;
          const parts = prev.parts.slice();
          parts[idx] = { ...found, voiceTiming: timing };
          return { ...prev, parts };
        });
        return timing;
      } catch {
        return null;
      }
    },
    []
  );

  const handleStoryGenerated = (draft: StoryDraft) => {
    setIsPlaying(false);
    voiceAlignTokenRef.current++;
    const wp = workspaceRef.current;
    const activeIdx = Math.min(wp.activeIndex, Math.max(0, wp.parts.length - 1));
    const priorVoice = wp.parts[activeIdx]?.voice ?? null;
    const now = Date.now();
    const parts: StoryPart[] = draft.parts.map((part, idx) => ({
      id: `part-${now}-${idx}`,
      partLabel: part.partLabel,
      text: part.text,
      scenes: part.scenes,
      voiceTiming: null,
      // Single-part keeps the previous studio behavior of carrying the loaded voice.
      // Multi-part starts with fresh per-part voices.
      voice: draft.parts.length === 1 ? priorVoice : null,
      estimatedSec: part.estimatedSec,
    }));
    const nextWorkspace: StoryWorkspace = {
      meta: draft.meta,
      parts,
      activeIndex: 0,
    };
    setWorkspace(nextWorkspace);
    setSourceText(draft.sourceText);
    timeRef.current = 0;
    setCurrentTime(0);

    const totalScenes = parts.reduce((sum, part) => sum + part.scenes.length, 0);
    if (parts.length > 1) {
      setStatusMessage(
        `Ready · ${totalScenes} scenes split into ${parts.length} parts · Part 1 selected.`
      );
      return;
    }

    setStatusMessage(`Ready · ${parts[0].scenes.length} scenes created.`);
    const carriedVoice = parts[0].voice;
    if (carriedVoice) {
      setStatusMessage(
        `Ready · ${parts[0].scenes.length} scenes created · aligning captions to voice…`
      );
      const target = buildStoryProject(nextWorkspace.meta, parts[0], 0, 1);
      realignToVoice(target, carriedVoice, 'auto', parts[0].id).then((timing) => {
        if (timing) {
          setStatusMessage(
            `Ready · ${parts[0].scenes.length} scenes · captions aligned to ${carriedVoice.fileName} (${timing.voiceDurationSec.toFixed(1)}s).`
          );
        }
      });
    }
  };

  const handleSetVoice = (asset: VoiceAsset | null) => {
    const wp = workspaceRef.current;
    const idx = Math.min(wp.activeIndex, Math.max(0, wp.parts.length - 1));
    const part = wp.parts[idx];
    if (!part) return;
    const partId = part.id;
    const tag = wp.parts.length > 1 ? `Part ${idx + 1}/${wp.parts.length} · ` : '';

    setWorkspace((prev) => {
      const i = prev.parts.findIndex((p) => p.id === partId);
      if (i < 0) return prev;
      const parts = prev.parts.slice();
      parts[i] = { ...parts[i], voice: asset, voiceTiming: null };
      return { ...prev, parts };
    });

    if (asset) {
      setStatusMessage(
        `${tag}Voice loaded (${asset.durationSec.toFixed(1)}s). Aligning captions to speech…`
      );
      const target = buildStoryProject(
        wp.meta,
        { ...part, voiceTiming: null },
        idx,
        wp.parts.length
      );
      realignToVoice(target, asset, 'auto', partId).then((timing) => {
        if (timing) {
          setStatusMessage(
            `${tag}Voice loaded (${asset.durationSec.toFixed(1)}s) · captions follow speech timestamps.`
          );
        } else {
          const current = workspaceRef.current.parts.find((p) => p.id === partId);
          if (current?.voice?.url === asset.url) {
            setStatusMessage(
              `${tag}Voice loaded (${asset.durationSec.toFixed(1)}s). Click Sync to align.`
            );
          }
        }
      });
    } else {
      voiceAlignTokenRef.current++;
      setStatusMessage('');
    }
  };

  const handleSelectPart = (index: number) => {
    if (isExporting || isSyncing) return;
    const wp = workspaceRef.current;
    if (index === wp.activeIndex || index < 0 || index >= wp.parts.length) return;
    setIsPlaying(false);
    voiceAlignTokenRef.current++;
    timeRef.current = 0;
    setCurrentTime(0);
    setWorkspace((prev) => ({ ...prev, activeIndex: index }));
    const chosen = wp.parts[index];
    setStatusMessage(
      `Part ${index + 1} of ${wp.parts.length} selected${chosen?.voice ? '' : ' · no voice yet'}.`
    );
  };

  const handleSync = async () => {
    if (isSyncing || isExporting) return;

    const wp = workspaceRef.current;
    const idx = Math.min(wp.activeIndex, Math.max(0, wp.parts.length - 1));
    const part = wp.parts[idx];
    const asset = part?.voice ?? null;
    const tag = wp.parts.length > 1 ? `Part ${idx + 1}/${wp.parts.length} · ` : '';
    if (!part) return;

    if (!asset) {
      // Without voice, timeline.ts paces each caption at >= 2 s (or 0.45 s per word)
      // and every shot at >= 3 s automatically — no crunching needed.
      setStatusMessage(
        `${tag}No voice loaded · natural pacing active (captions ≥ 2 s or 0.45 s/word, shots ≥ 3 s).`
      );
      return;
    }

    setIsSyncing(true);
    setIsPlaying(false);
    setStatusMessage(`${tag}Syncing captions to voice audio...`);
    const syncToken = ++voiceAlignTokenRef.current;
    let nextProject = buildStoryProject(wp.meta, part, idx, wp.parts.length);
    let usedServer = false;

    // Optional server-side transcription (improves visual cues when configured).
    // Story wording is kept exact: server segments never overwrite narration/caption text.
    try {
      const { base64, mimeType } = await blobUrlToBase64(asset.url);
      const res = await fetch('/api/voice/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: base64,
          mimeType,
          durationSec: asset.durationSec,
          scenes: nextProject.scenes,
        }),
      });
      const data = res.ok ? await res.json() : null;
      const segments = data && Array.isArray(data.segments) ? data.segments : [];
      if (segments.length === nextProject.scenes.length && segments.length > 0) {
        nextProject = {
          ...nextProject,
          voiceTiming: null,
          scenes: nextProject.scenes.map((scene, sceneIdx) => {
            const seg = segments[sceneIdx] as any;
            if (!seg) return scene;
            const existingChunks = scene.captionChunks || [];
            const segChunks = Array.isArray(seg.captionChunks) ? seg.captionChunks : [];
            const chunksMatch =
              existingChunks.length > 0 &&
              segChunks.length === existingChunks.length &&
              normalizeStoryText(segChunks.map((c: any) => String(c?.text || '')).join(' ')) ===
                normalizeStoryText(existingChunks.map((c) => c.text).join(' '));
            return {
              ...scene,
              // Preserve exact story wording; only adopt visual metadata and timing.
              captionChunks: chunksMatch
                ? existingChunks.map((chunk, ci) => ({
                    ...chunk,
                    startSec:
                      typeof segChunks[ci]?.startSec === 'number'
                        ? segChunks[ci].startSec
                        : chunk.startSec,
                    endSec:
                      typeof segChunks[ci]?.endSec === 'number'
                        ? segChunks[ci].endSec
                        : chunk.endSec,
                    visualCue: segChunks[ci]?.visualCue || chunk.visualCue,
                  }))
                : scene.captionChunks,
              location: seg.location || scene.location,
              locationType: seg.locationType || scene.locationType,
              timeOfDay: seg.timeOfDay || scene.timeOfDay,
              weatherCondition: seg.weatherCondition || scene.weatherCondition,
              mood: seg.mood || scene.mood,
              importantObjects:
                Array.isArray(seg.importantObjects) && seg.importantObjects.length > 0
                  ? seg.importantObjects
                  : scene.importantObjects,
              visibleActions:
                Array.isArray(seg.visibleActions) && seg.visibleActions.length > 0
                  ? seg.visibleActions
                  : scene.visibleActions,
              expression: seg.expression || scene.expression,
              pose: seg.pose || scene.pose,
              prop: seg.prop || scene.prop,
              weather: seg.weather || scene.weather,
              sweatDrops:
                typeof seg.sweatDrops === 'boolean' ? seg.sweatDrops : scene.sweatDrops,
              background: seg.background || scene.background,
            };
          }),
        };
        usedServer = true;
      }
    } catch {
      // Server sync unavailable (e.g. no GEMINI_API_KEY): fall back to local alignment.
    }

    try {
      const timing = await alignProjectToVoice(
        nextProject,
        asset.url,
        asset.durationSec,
        usedServer ? 'sync' : 'auto'
      );
      if (syncToken !== voiceAlignTokenRef.current) return;
      setWorkspace((prev) => {
        const i = prev.parts.findIndex((p) => p.id === part.id);
        if (i < 0) return prev;
        const found = prev.parts[i];
        if ((found.voice?.url || null) !== asset.url) return prev;
        const current = buildStoryProject(prev.meta, found, i, prev.parts.length);
        // Do not clobber scene text edits made while syncing.
        if (getTimingSignature(current) !== getTimingSignature(nextProject)) return prev;
        const parts = prev.parts.slice();
        parts[i] = { ...found, scenes: nextProject.scenes, voiceTiming: timing };
        return { ...prev, parts };
      });
      timeRef.current = 0;
      setCurrentTime(0);
      setStatusMessage(
        usedServer
          ? `${tag}Synced to ${asset.fileName} (${timing.voiceDurationSec.toFixed(1)}s, ${timing.scenes.length} scenes).`
          : `${tag}Aligned to ${asset.fileName} (${timing.voiceDurationSec.toFixed(1)}s) · captions & scenes follow speech.`
      );
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setIsSyncing(false);
    }
  };

  const handleExportMp4 = async () => {
    if (isExporting) return;
    setIsPlaying(false);
    setIsExporting(true);
    exportingRef.current = true;
    setExportProgress(0);
    setStatusMessage(
      isMultiPart ? `Preparing MP4 export (Part ${activeIndex + 1}/${partCount})…` : 'Preparing MP4 export…'
    );

    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const mp4FileName = isMultiPart
      ? `3d-test-${stamp}-part-${activeIndex + 1}.mp4`
      : `3d-test-${stamp}.mp4`;

    try {
      const result = await exportProjectMp4({
        project,
        voiceUrl: activeVoice?.url || null,
        musicPresetId: music.presetId,
        customMusicUrl: music.customUrl || null,
        customSfx,
        musicVolume,
        sfxVolume,
        onProgress: (progress, label) => {
          const pct = Math.max(0, Math.min(100, Math.round(progress * 100)));
          setExportProgress(pct);
          setStatusMessage(label);
        },
      });

      // Save the finished MP4 straight from the browser (no server upload or transcoding)
      const url = URL.createObjectURL(result.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = mp4FileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);

      setExportProgress(100);
      const sizeMb = (result.blob.size / (1024 * 1024)).toFixed(1);
      setStatusMessage(
        `Done! ${mp4FileName} (${result.width}×${result.height} H.264/AAC, ${result.duration.toFixed(1)}s, ${sizeMb} MB) is in your Downloads folder.`
      );
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? `Export failed: ${err.message}` : 'Export failed.'
      );
    } finally {
      exportingRef.current = false;
      setIsExporting(false);
      // Redraw the preview with the 720×1280 renderer restored
      drawAt(timeRef.current, false);
    }
  };

  const activeMusicLabel = music.customFileName
    ? music.customFileName
    : MUSIC_PRESETS.find((p) => p.id === music.presetId)?.label || 'Morning Acoustic';

  const statusLine =
    statusMessage ||
    `Ready · ${isMultiPart ? `Part ${activeIndex + 1}/${partCount} · ` : ''}${project.scenes.length} scenes · ${totalDuration.toFixed(1)}s`;

  const scrubProgress = totalDuration > 0 ? currentTime / totalDuration : 0;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#14171a] text-[#eef0f3]">
      {/* Studio Header */}
      <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-[#2c323b] bg-[#1b1f24] px-5">
        <StudioLogo />
        <div className="hidden items-center gap-3 text-xs text-neutral-400 sm:flex">
          <span className="truncate max-w-[260px]">
            {project.title}
            {isMultiPart ? ` · Part ${activeIndex + 1}/${partCount}` : ''}
          </span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{totalDuration.toFixed(1)}s</span>
          <span aria-hidden="true">·</span>
          <span>9:16 HD</span>
        </div>
      </header>

      {/* Main Studio Workspace */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Center Animated Video Stage */}
        <main className="flex min-h-0 flex-1 flex-col items-center justify-between gap-4 overflow-hidden bg-[#14171a] px-4 py-5 lg:px-8">
          <div className="flex min-h-0 flex-1 w-full items-center justify-center">
            <div
              className={`relative h-full aspect-[9/16] overflow-hidden rounded-md bg-[#0f1215] shadow-[0_18px_50px_rgba(0,0,0,0.65)] ring-1 ring-white/5 ${
                isMultiPart ? 'max-h-[calc(100vh-205px)]' : 'max-h-[calc(100vh-160px)]'
              }`}
            >
              <canvas
                ref={canvasRef}
                width={CANVAS_WIDTH}
                height={CANVAS_HEIGHT}
                onClick={handleTogglePlay}
                className="h-full w-full cursor-pointer object-contain"
                aria-label="Animated story video preview"
              />
              {isExporting && (
                <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-4 pb-4 pt-10 text-center">
                  <div className="text-xs font-semibold text-[#f5b82e] tabular-nums">
                    Exporting {exportProgress}%
                  </div>
                </div>
              )}
            </div>
          </div>

          {isMultiPart && (
            <div className="flex w-full max-w-[600px] shrink-0 items-center gap-2 pb-0.5 overflow-x-auto">
              <span className="text-[11px] font-medium uppercase tracking-wide text-neutral-500 shrink-0">
                Parts
              </span>
              {workspace.parts.map((part, index) => (
                <button
                  key={part.id}
                  type="button"
                  onClick={() => handleSelectPart(index)}
                  disabled={isExporting || isSyncing}
                  aria-pressed={index === activeIndex}
                  title={`${part.partLabel} · ${part.scenes.length} scenes${part.voice ? '' : ' · no voice yet'}`}
                  className={`rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-60 ${
                    index === activeIndex
                      ? 'border-[#f5b82e] bg-[#f5b82e]/15 text-[#f5b82e]'
                      : 'border-[#3a414c] bg-[#22272f] text-neutral-300 hover:bg-[#2a313c] hover:text-white'
                  }`}
                >
                  Part {index + 1}
                  {part.voice ? '' : ' · no voice'}
                </button>
              ))}
            </div>
          )}

          {/* Minimalist Transport Bar matching screenshot */}
          <div className="flex w-full max-w-[600px] shrink-0 items-center gap-4 pb-1">
            <button
              type="button"
              onClick={handleTogglePlay}
              disabled={isExporting}
              className="flex h-[38px] min-w-[92px] items-center justify-center gap-2 rounded-md border border-[#3a414c] bg-[#2a2f37] px-4 text-sm font-semibold text-white hover:bg-[#343a44] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {isPlaying ? (
                <>
                  <Pause className="h-3.5 w-3.5 fill-current" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>Play</span>
                </>
              )}
            </button>

            <div className="flex flex-1 items-center gap-3">
              <input
                type="range"
                min={0}
                max={totalDuration || 1}
                step={0.05}
                value={currentTime}
                onChange={(e) => handleScrub(Number(e.target.value))}
                disabled={isExporting}
                aria-label="Video timeline"
                className="studio-slider w-full"
                style={{ background: sliderBackground(scrubProgress) }}
              />
              <span className="hidden text-xs text-neutral-400 tabular-nums font-mono sm:inline shrink-0">
                {formatTime(currentTime)}
              </span>
            </div>
          </div>
        </main>

        {/* Right Controls Sidebar — Exact 1-2-3-4-Export Workflow */}
        <aside className="flex w-full shrink-0 flex-col border-t border-[#2c323b] bg-[#1b1f24] lg:h-full lg:w-[310px] lg:border-l lg:border-t-0 overflow-y-auto studio-scroll">
          {/* 1. Story */}
          <section className="border-b border-[#2c323b] px-5 py-4 space-y-2.5">
            <h2 className="text-[14px] font-bold text-white">1. Story</h2>
            <button
              type="button"
              onClick={() => setStoryOpen(true)}
              className="flex h-[38px] w-full items-center justify-center rounded-md border border-[#3a424d] bg-[#22272f] px-4 text-[13px] font-semibold text-white hover:bg-[#2a313c] hover:border-[#4d5665] transition-colors whitespace-nowrap"
            >
              Paste story
            </button>
          </section>

          {/* 2. Voice */}
          <section className="border-b border-[#2c323b] px-5 py-4 space-y-2.5">
            <h2 className="text-[14px] font-bold text-white">2. Voice</h2>
            <button
              type="button"
              onClick={() => setVoiceOpen(true)}
              className="flex h-[38px] w-full items-center justify-center rounded-md border border-[#3a424d] bg-[#22272f] px-4 text-[13px] font-semibold text-white hover:bg-[#2a313c] hover:border-[#4d5665] transition-colors whitespace-nowrap truncate"
            >
              {activeVoice
                ? `Voice: ${activeVoice.fileName}`
                : isMultiPart
                  ? `Voice (audio) · Part ${activeIndex + 1}`
                  : 'Voice (audio)'}
            </button>
            <button
              type="button"
              onClick={handleSync}
              disabled={isSyncing || isExporting}
              className="flex h-[38px] w-full items-center justify-center gap-2 rounded-md border border-[#3a424d] bg-[#22272f] px-4 text-[13px] font-semibold text-white hover:bg-[#2a313c] hover:border-[#4d5665] disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              {isSyncing && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#f5b82e]" />}
              <span>{isSyncing ? 'Syncing...' : 'Sync'}</span>
            </button>
          </section>

          {/* 3. Music */}
          <section className="border-b border-[#2c323b] px-5 py-4 space-y-3">
            <h2 className="text-[14px] font-bold text-white">3. Music</h2>
            <button
              type="button"
              onClick={() => setMusicOpen(true)}
              className="flex h-[38px] w-full items-center justify-center rounded-md border border-[#3a424d] bg-[#22272f] px-4 text-[13px] font-semibold text-white hover:bg-[#2a313c] hover:border-[#4d5665] transition-colors whitespace-nowrap truncate"
              title={activeMusicLabel}
            >
              Background music
            </button>
            <div className="flex items-center gap-3 pt-0.5">
              <label
                htmlFor="music-vol"
                className="w-[92px] shrink-0 text-[12px] text-neutral-400 whitespace-nowrap"
              >
                Music volume
              </label>
              <input
                id="music-vol"
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={musicVolume}
                onChange={(e) => setMusicVolume(Number(e.target.value))}
                className="studio-slider flex-1"
                style={{ background: sliderBackground(musicVolume) }}
              />
            </div>
          </section>

          {/* 4. Sound effects */}
          <section className="border-b border-[#2c323b] px-5 py-4 space-y-3">
            <h2 className="text-[14px] font-bold text-white">4. Sound effects</h2>
            <button
              type="button"
              onClick={() => setSfxOpen(true)}
              className="flex h-[38px] w-full items-center justify-center rounded-md border border-[#3a424d] bg-[#22272f] px-4 text-[13px] font-semibold text-white hover:bg-[#2a313c] hover:border-[#4d5665] transition-colors whitespace-nowrap"
            >
              {customSfx.length > 0 ? `Custom SFX (${customSfx.length})` : 'Custom SFX'}
            </button>
            <div className="flex items-center gap-3 pt-0.5">
              <label
                htmlFor="sfx-vol"
                className="w-[92px] shrink-0 text-[12px] text-neutral-400 whitespace-nowrap"
              >
                SFX volume
              </label>
              <input
                id="sfx-vol"
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={sfxVolume}
                onChange={(e) => setSfxVolume(Number(e.target.value))}
                className="studio-slider flex-1"
                style={{ background: sliderBackground(sfxVolume) }}
              />
            </div>
          </section>

          {/* Export Area & Active Scene Editor */}
          <div className="mt-auto flex flex-col gap-3.5 px-5 py-4">
            <p className="text-[12px] leading-snug text-neutral-400">{statusLine}</p>

            <button
              type="button"
              onClick={handleExportMp4}
              disabled={isExporting}
              className="flex h-[44px] w-full items-center justify-center gap-2 rounded-md bg-[#f5b82e] px-4 text-[14px] font-bold text-[#14171a] hover:bg-[#ffca4d] disabled:opacity-65 transition-colors whitespace-nowrap"
            >
              {isExporting && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{isExporting ? `Exporting ${exportProgress}%` : 'Export MP4'}</span>
            </button>

            <button
              type="button"
              onClick={() => setEditorOpen(true)}
              className="flex w-full items-center justify-between gap-2 rounded-md border border-[#303742] bg-[#161a1e] px-3.5 py-3 text-left hover:border-[#4b5463] hover:bg-[#1e2329] transition-colors"
            >
              <div className="min-w-0">
                <div className="text-[12px] font-semibold text-neutral-200">
                  Edit scenes &amp; cast
                </div>
                <div className="truncate text-[11px] text-neutral-400 tabular-nums">
                  Scene {activeSceneInfo.sceneIndex + 1}/{project.scenes.length} ·{' '}
                  {activeSceneInfo.scene.title}
                </div>
              </div>
              <SlidersHorizontal className="h-4 w-4 shrink-0 text-neutral-400" />
            </button>
          </div>
        </aside>
      </div>

      {/* Studio Modals */}
      <StoryModal
        open={storyOpen}
        initialText={sourceText}
        initialPartLabel={isMultiPart ? 'PART 1' : project.partLabel}
        onClose={() => setStoryOpen(false)}
        onGenerated={handleStoryGenerated}
      />

      <VoiceModal
        open={voiceOpen}
        storyText={project.fullText}
        currentVoice={activeVoice}
        voice={voiceSettings.voiceName}
        style={voiceSettings.style}
        partNumber={activeIndex + 1}
        partCount={partCount}
        onChangeVoice={(voiceName) =>
          setVoiceSettings((prev) => ({ ...prev, voiceName }))
        }
        onChangeStyle={(style) => setVoiceSettings((prev) => ({ ...prev, style }))}
        onClose={() => setVoiceOpen(false)}
        onSetVoice={handleSetVoice}
      />

      <MusicModal
        open={musicOpen}
        music={music}
        onClose={() => setMusicOpen(false)}
        onSelectPreset={(presetId: MusicPresetId) =>
          setMusic({ presetId, customUrl: undefined, customFileName: undefined })
        }
        onUploadMusic={(url, fileName) =>
          setMusic({ ...music, customUrl: url, customFileName: fileName })
        }
        onClearCustom={() =>
          setMusic({
            presetId: music.presetId === 'none' ? 'morning_acoustic' : music.presetId,
            customUrl: undefined,
            customFileName: undefined,
          })
        }
      />

      <SfxModal
        open={sfxOpen}
        customSfx={customSfx}
        onClose={() => setSfxOpen(false)}
        onAddCustomSfx={(asset) => setCustomSfx((prev) => [...prev, asset])}
        onRemoveCustomSfx={(id) =>
          setCustomSfx((prev) => prev.filter((item) => item.id !== id))
        }
      />

      <SceneEditorModal
        open={editorOpen}
        project={project}
        activeSceneIndex={activeSceneInfo.sceneIndex}
        onClose={() => setEditorOpen(false)}
        onUpdateProject={handleUpdateProject}
        onJumpToScene={handleJumpToScene}
      />
    </div>
  );
}
