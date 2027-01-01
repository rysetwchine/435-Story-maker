import { Plus, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BACKGROUND_LIST, SFX_OPTIONS } from '../data/presets';
import {
  BackgroundId,
  CameraMotion,
  CharacterExpression,
  CharacterHat,
  CharacterPose,
  CharacterProp,
  CharacterStyle,
  LocationType,
  SceneMood,
  SfxId,
  StoryProject,
  StoryScene,
  TimeOfDay,
  WeatherCondition,
  WeatherEffect,
} from '../types/story';

interface SceneEditorModalProps {
  open: boolean;
  project: StoryProject;
  activeSceneIndex: number;
  onClose: () => void;
  onUpdateProject: (updater: (prev: StoryProject) => StoryProject) => void;
  onJumpToScene: (index: number) => void;
}

const EXPRESSIONS: CharacterExpression[] = [
  'tired',
  'happy',
  'talking',
  'surprised',
  'sad',
  'determined',
  'sleeping',
];

const POSES: CharacterPose[] = [
  'digging',
  'idle',
  'walking',
  'waving',
  'thinking',
  'celebrating',
  'pointing',
  'carrying',
];

const PROPS: CharacterProp[] = [
  'shovel',
  'basket',
  'bag',
  'book',
  'lantern',
  'broom',
  'coin',
  'none',
];

const CAMERAS: CameraMotion[] = ['zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'static'];
const WEATHERS: WeatherEffect[] = ['leaves', 'fireflies', 'sparkles', 'rain', 'sunbeams', 'none'];
const HATS: CharacterHat[] = ['straw', 'cap', 'none'];
const LOCATION_TYPES: Array<{ id: LocationType; label: string }> = [
  { id: 'farm_village', label: 'Farm / Village' },
  { id: 'market_town', label: 'Town Market' },
  { id: 'hut_home', label: 'Bamboo Hut / Home' },
  { id: 'forest', label: 'Forest' },
  { id: 'coastal_beach', label: 'Coastal Beach' },
  { id: 'riverbank', label: 'Riverbank' },
  { id: 'mountain_trail', label: 'Mountain Trail' },
  { id: 'meadow', label: 'Meadow / Garden' },
  { id: 'city_street', label: 'City Street' },
];
const TIMES_OF_DAY: TimeOfDay[] = [
  'dawn',
  'morning',
  'noon',
  'afternoon',
  'sunset',
  'dusk',
  'night',
];
const WEATHER_CONDITIONS: WeatherCondition[] = [
  'sunny',
  'clear',
  'breezy',
  'cloudy',
  'foggy',
  'rainy',
  'stormy',
  'starry',
];
const MOODS: SceneMood[] = [
  'cheerful',
  'peaceful',
  'hopeful',
  'warm',
  'tired',
  'sad',
  'dramatic',
  'mysterious',
  'exciting',
  'magical',
];

export function SceneEditorModal({
  open,
  project,
  activeSceneIndex,
  onClose,
  onUpdateProject,
  onJumpToScene,
}: SceneEditorModalProps) {
  const [selectedIdx, setSelectedIdx] = useState(activeSceneIndex);
  const [tab, setTab] = useState<'scene' | 'cast'>('scene');

  useEffect(() => {
    if (open) {
      setSelectedIdx(activeSceneIndex);
    }
  }, [open, activeSceneIndex]);

  if (!open) return null;

  const safeIdx = Math.min(selectedIdx, Math.max(0, project.scenes.length - 1));
  const scene = project.scenes[safeIdx];
  const isMultiPart = (project.partCount ?? 1) > 1;

  const updateScene = (patch: Partial<StoryScene>) => {
    onUpdateProject((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s, i) => (i === safeIdx ? { ...s, ...patch } : s)),
    }));
  };

  const updateChar = (patch: Partial<CharacterStyle>) => {
    onUpdateProject((prev) => ({
      ...prev,
      character: { ...prev.character, ...patch },
    }));
  };

  const addScene = () => {
    const newScene: StoryScene = {
      id: `scene-${Date.now()}`,
      title: `Scene ${project.scenes.length + 1}`,
      narration: 'New scene narration line.',
      caption: 'new scene',
      captionChunks: [{ text: 'new scene', startSec: 0, endSec: 4 }],
      durationSec: 4,
      background: 'village_farm',
      location: 'Rural village path',
      locationType: 'farm_village',
      timeOfDay: 'morning',
      weatherCondition: 'sunny',
      mood: 'cheerful',
      importantObjects: ['bahay kubo', 'mango tree'],
      expression: 'happy',
      pose: 'waving',
      prop: 'none',
      camera: 'zoom_in',
      weather: 'leaves',
      sfx: 'pop',
      sweatDrops: false,
      characterX: 0,
      characterScale: 1,
    };
    onUpdateProject((prev) => ({ ...prev, scenes: [...prev.scenes, newScene] }));
    setSelectedIdx(project.scenes.length);
    onJumpToScene(project.scenes.length);
  };

  const removeScene = (idx: number) => {
    if (project.scenes.length <= 1) return;
    onUpdateProject((prev) => ({
      ...prev,
      scenes: prev.scenes.filter((_, i) => i !== idx),
    }));
    const nextIdx = Math.max(0, idx - 1);
    setSelectedIdx(nextIdx);
    onJumpToScene(nextIdx);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Edit scenes and character"
    >
      <div className="w-full max-w-2xl rounded-xl border border-[#2e343e] bg-[#1b1f24] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#2e343e] px-5 py-4">
          <div className="flex items-center gap-4">
            <h2 className="text-base font-semibold text-white">Scenes &amp; cast</h2>
            <div className="flex rounded-lg bg-[#14171a] p-0.5">
              <button
                type="button"
                onClick={() => setTab('scene')}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                  tab === 'scene' ? 'bg-[#232830] text-white' : 'text-neutral-400 hover:text-white'
                }`}
              >
                Scenes ({project.scenes.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('cast')}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                  tab === 'cast' ? 'bg-[#232830] text-white' : 'text-neutral-400 hover:text-white'
                }`}
              >
                Character
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-neutral-400 hover:bg-[#232830] hover:text-white transition-colors"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {tab === 'scene' && scene ? (
          <div className="grid max-h-[68vh] grid-cols-1 overflow-y-auto studio-scroll md:grid-cols-[190px_1fr]">
            <div className="border-b border-[#2e343e] p-3 md:border-b-0 md:border-r">
              <div className="space-y-1.5">
                {project.scenes.map((s, idx) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setSelectedIdx(idx);
                      onJumpToScene(idx);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                      idx === safeIdx
                        ? 'bg-[#f5b82e]/15 text-[#f5b82e] font-semibold'
                        : 'text-neutral-300 hover:bg-[#232830]'
                    }`}
                  >
                    <span className="truncate">
                      {idx + 1}. {s.title}
                    </span>
                    <span className="tabular-nums text-[11px] opacity-75 shrink-0">
                      {s.durationSec.toFixed(1)}s
                    </span>
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={addScene}
                className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-[#3f4754] py-2 text-xs font-medium text-neutral-300 hover:border-[#f5b82e] hover:text-white transition-colors"
              >
                <Plus className="h-3.5 w-3.5" />
                Add scene
              </button>
            </div>

            <div className="space-y-3.5 p-4">
              <div className="flex items-center justify-between gap-2">
                <input
                  type="text"
                  value={scene.title}
                  onChange={(e) => updateScene({ title: e.target.value })}
                  className="flex-1 rounded-lg border border-[#2e343e] bg-[#14171a] px-3 py-1.5 text-sm font-medium text-white focus:border-[#f5b82e] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => removeScene(safeIdx)}
                  disabled={project.scenes.length <= 1}
                  className="rounded-lg border border-[#2e343e] p-2 text-neutral-400 hover:text-red-400 disabled:opacity-30"
                  aria-label="Delete scene"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-1">
                <label className="text-xs text-neutral-400">Caption text</label>
                <input
                  type="text"
                  value={scene.caption}
                  onChange={(e) =>
                    updateScene({
                      caption: e.target.value,
                      captionChunks: [
                        { text: e.target.value, startSec: 0, endSec: scene.durationSec },
                      ],
                    })
                  }
                  className="w-full rounded-lg border border-[#2e343e] bg-[#14171a] px-3 py-1.5 text-sm text-white focus:border-[#f5b82e] focus:outline-none"
                />
              </div>

              <div className="space-y-2.5 rounded-lg border border-[#2e343e] bg-[#161a1e] p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[#f5b82e]">
                  Scene setting analysis
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <label className="col-span-2 space-y-1 text-xs text-neutral-400">
                    <span>Location description</span>
                    <input
                      type="text"
                      value={scene.location || ''}
                      onChange={(e) => updateScene({ location: e.target.value })}
                      placeholder="e.g., Rainy town market, starry riverbank"
                      className="w-full rounded-lg border border-[#2e343e] bg-[#14171a] px-2.5 py-1.5 text-xs text-white focus:border-[#f5b82e] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1 text-xs text-neutral-400">
                    <span>Environment</span>
                    <select
                      value={scene.locationType || 'farm_village'}
                      onChange={(e) =>
                        updateScene({ locationType: e.target.value as LocationType })
                      }
                      className="w-full rounded-lg border border-[#2e343e] bg-[#14171a] px-2.5 py-1.5 text-xs text-white focus:border-[#f5b82e] focus:outline-none"
                    >
                      {LOCATION_TYPES.map((lt) => (
                        <option key={lt.id} value={lt.id}>
                          {lt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1 text-xs text-neutral-400">
                    <span>Time of day</span>
                    <select
                      value={scene.timeOfDay || 'morning'}
                      onChange={(e) =>
                        updateScene({ timeOfDay: e.target.value as TimeOfDay })
                      }
                      className="w-full rounded-lg border border-[#2e343e] bg-[#14171a] px-2.5 py-1.5 text-xs text-white capitalize focus:border-[#f5b82e] focus:outline-none"
                    >
                      {TIMES_OF_DAY.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1 text-xs text-neutral-400">
                    <span>Weather</span>
                    <select
                      value={scene.weatherCondition || 'sunny'}
                      onChange={(e) =>
                        updateScene({ weatherCondition: e.target.value as WeatherCondition })
                      }
                      className="w-full rounded-lg border border-[#2e343e] bg-[#14171a] px-2.5 py-1.5 text-xs text-white capitalize focus:border-[#f5b82e] focus:outline-none"
                    >
                      {WEATHER_CONDITIONS.map((w) => (
                        <option key={w} value={w}>
                          {w}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1 text-xs text-neutral-400">
                    <span>Mood</span>
                    <select
                      value={scene.mood || 'peaceful'}
                      onChange={(e) => updateScene({ mood: e.target.value as SceneMood })}
                      className="w-full rounded-lg border border-[#2e343e] bg-[#14171a] px-2.5 py-1.5 text-xs text-white capitalize focus:border-[#f5b82e] focus:outline-none"
                    >
                      {MOODS.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="col-span-2 space-y-1 text-xs text-neutral-400">
                    <span>Important objects (comma-separated)</span>
                    <input
                      type="text"
                      value={(scene.importantObjects || []).join(', ')}
                      onChange={(e) =>
                        updateScene({
                          importantObjects: e.target.value
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      placeholder="e.g., boat, campfire, well, treasure box, flowers"
                      className="w-full rounded-lg border border-[#2e343e] bg-[#14171a] px-2.5 py-1.5 text-xs text-white focus:border-[#f5b82e] focus:outline-none"
                    />
                  </label>
                  <label className="col-span-2 space-y-1 text-xs text-neutral-400">
                    <span>Visible actions (comma-separated)</span>
                    <input
                      type="text"
                      value={(scene.visibleActions || []).join(', ')}
                      onChange={(e) =>
                        updateScene({
                          visibleActions: e.target.value
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      placeholder="e.g., digging soil, selling mangoes, walking under rain"
                      className="w-full rounded-lg border border-[#2e343e] bg-[#14171a] px-2.5 py-1.5 text-xs text-white focus:border-[#f5b82e] focus:outline-none"
                    />
                  </label>
                </div>
                {scene.captionChunks && scene.captionChunks.some((c) => c.visualCue) && (
                  <div className="space-y-1 border-t border-[#262c36] pt-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                      Caption line cues
                    </div>
                    {scene.captionChunks.map((ch, idx) =>
                      ch.visualCue ? (
                        <div key={idx} className="text-[11px] leading-snug text-neutral-300">
                          <span className="font-medium text-white">&ldquo;{ch.text}&rdquo;:</span>{' '}
                          <span className="text-neutral-400">
                            {ch.visualCue.location}, {ch.visualCue.timeOfDay},{' '}
                            {ch.visualCue.weatherCondition}, {ch.visualCue.mood}
                            {ch.visualCue.visibleActions.length > 0
                              ? ` · ${ch.visualCue.visibleActions.join(', ')}`
                              : ''}
                            {ch.visualCue.objectTransition && ch.visualCue.objectTransition.type !== 'none' ? (
                              <span className="text-amber-400">
                                {' '}
                                · {ch.visualCue.objectTransition.target}:{' '}
                                {ch.visualCue.objectTransition.fromState || ch.visualCue.objectTransition.type.replaceAll('_', ' ')}
                                {ch.visualCue.objectTransition.toState
                                  ? ` → ${ch.visualCue.objectTransition.toState}`
                                  : ''}
                              </span>
                            ) : null}
                          </span>
                        </div>
                      ) : null
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1 text-xs text-neutral-400">
                  <span>Background</span>
                  <select
                    value={scene.background}
                    onChange={(e) => updateScene({ background: e.target.value as BackgroundId })}
                    className="w-full rounded-lg border border-[#2e343e] bg-[#14171a] px-2.5 py-2 text-xs text-white focus:border-[#f5b82e] focus:outline-none"
                  >
                    {BACKGROUND_LIST.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs text-neutral-400">
                  <span>Duration (sec)</span>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    step={0.1}
                    value={scene.durationSec}
                    onChange={(e) =>
                      updateScene({ durationSec: Math.max(1, Number(e.target.value) || 4) })
                    }
                    className="w-full rounded-lg border border-[#2e343e] bg-[#14171a] px-2.5 py-2 text-xs text-white tabular-nums focus:border-[#f5b82e] focus:outline-none"
                  />
                </label>

                <label className="space-y-1 text-xs text-neutral-400">
                  <span>Expression</span>
                  <select
                    value={scene.expression}
                    onChange={(e) =>
                      updateScene({ expression: e.target.value as CharacterExpression })
                    }
                    className="w-full rounded-lg border border-[#2e343e] bg-[#14171a] px-2.5 py-2 text-xs text-white capitalize focus:border-[#f5b82e] focus:outline-none"
                  >
                    {EXPRESSIONS.map((x) => (
                      <option key={x} value={x}>
                        {x}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs text-neutral-400">
                  <span>Pose / action</span>
                  <select
                    value={scene.pose}
                    onChange={(e) => updateScene({ pose: e.target.value as CharacterPose })}
                    className="w-full rounded-lg border border-[#2e343e] bg-[#14171a] px-2.5 py-2 text-xs text-white capitalize focus:border-[#f5b82e] focus:outline-none"
                  >
                    {POSES.map((x) => (
                      <option key={x} value={x}>
                        {x}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs text-neutral-400">
                  <span>Hand prop</span>
                  <select
                    value={scene.prop}
                    onChange={(e) => updateScene({ prop: e.target.value as CharacterProp })}
                    className="w-full rounded-lg border border-[#2e343e] bg-[#14171a] px-2.5 py-2 text-xs text-white capitalize focus:border-[#f5b82e] focus:outline-none"
                  >
                    {PROPS.map((x) => (
                      <option key={x} value={x}>
                        {x}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs text-neutral-400">
                  <span>Camera motion</span>
                  <select
                    value={scene.camera}
                    onChange={(e) => updateScene({ camera: e.target.value as CameraMotion })}
                    className="w-full rounded-lg border border-[#2e343e] bg-[#14171a] px-2.5 py-2 text-xs text-white focus:border-[#f5b82e] focus:outline-none"
                  >
                    {CAMERAS.map((x) => (
                      <option key={x} value={x}>
                        {x.replace('_', ' ')}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs text-neutral-400">
                  <span>Atmosphere</span>
                  <select
                    value={scene.weather}
                    onChange={(e) => updateScene({ weather: e.target.value as WeatherEffect })}
                    className="w-full rounded-lg border border-[#2e343e] bg-[#14171a] px-2.5 py-2 text-xs text-white capitalize focus:border-[#f5b82e] focus:outline-none"
                  >
                    {WEATHERS.map((x) => (
                      <option key={x} value={x}>
                        {x}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs text-neutral-400">
                  <span>Sound effect</span>
                  <select
                    value={scene.sfx}
                    onChange={(e) => updateScene({ sfx: e.target.value as SfxId })}
                    className="w-full rounded-lg border border-[#2e343e] bg-[#14171a] px-2.5 py-2 text-xs text-white focus:border-[#f5b82e] focus:outline-none"
                  >
                    {SFX_OPTIONS.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="flex items-center gap-2 text-xs text-neutral-300 pt-1">
                <input
                  type="checkbox"
                  checked={Boolean(scene.sweatDrops)}
                  onChange={(e) => updateScene({ sweatDrops: e.target.checked })}
                  className="accent-[#f5b82e]"
                />
                Show sweat drops on character
              </label>
            </div>
          </div>
        ) : (
          <div className="space-y-4 p-5">
            {isMultiPart && (
              <p className="rounded-md border border-[#2e343e] bg-[#14171a] px-3 py-2 text-[11px] text-neutral-400">
                Character changes apply to all parts. The top badge stays automatic (PART 1, PART 2, ...).
              </p>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs text-neutral-400">
                <span>Top video badge{isMultiPart ? ' (auto per part)' : ''}</span>
                <input
                  type="text"
                  value={project.partLabel}
                  disabled={isMultiPart}
                  onChange={(e) =>
                    onUpdateProject((prev) => ({ ...prev, partLabel: e.target.value }))
                  }
                  className="w-full rounded-lg border border-[#2e343e] bg-[#14171a] px-3 py-2 text-sm text-white focus:border-[#f5b82e] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                />
                {isMultiPart && (
                  <span className="block text-[10px] text-neutral-500">
                    Auto: {project.partLabel} · characters are shared across all parts
                  </span>
                )}
              </label>
              <label className="space-y-1 text-xs text-neutral-400">
                <span>Hat style</span>
                <select
                  value={project.character.hat}
                  onChange={(e) => updateChar({ hat: e.target.value as CharacterHat })}
                  className="w-full rounded-lg border border-[#2e343e] bg-[#14171a] px-3 py-2 text-sm text-white capitalize focus:border-[#f5b82e] focus:outline-none"
                >
                  {HATS.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <label className="space-y-1 text-xs text-neutral-400">
                <span>Skin tone</span>
                <input
                  type="color"
                  value={project.character.skinTone}
                  onChange={(e) => updateChar({ skinTone: e.target.value })}
                  className="h-9 w-full cursor-pointer rounded border border-[#2e343e] bg-[#14171a] p-1"
                />
              </label>
              <label className="space-y-1 text-xs text-neutral-400">
                <span>Shirt</span>
                <input
                  type="color"
                  value={project.character.shirtColor}
                  onChange={(e) => updateChar({ shirtColor: e.target.value })}
                  className="h-9 w-full cursor-pointer rounded border border-[#2e343e] bg-[#14171a] p-1"
                />
              </label>
              <label className="space-y-1 text-xs text-neutral-400">
                <span>Shorts</span>
                <input
                  type="color"
                  value={project.character.shortsColor}
                  onChange={(e) => updateChar({ shortsColor: e.target.value })}
                  className="h-9 w-full cursor-pointer rounded border border-[#2e343e] bg-[#14171a] p-1"
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-6 pt-1">
              <label className="flex items-center gap-2 text-sm text-neutral-200">
                <input
                  type="checkbox"
                  checked={project.character.hasGlasses}
                  onChange={(e) => updateChar({ hasGlasses: e.target.checked })}
                  className="accent-[#f5b82e]"
                />
                Round eyeglasses
              </label>
              <label className="flex items-center gap-2 text-sm text-neutral-200">
                <input
                  type="checkbox"
                  checked={project.character.hasFreckles}
                  onChange={(e) => updateChar({ hasFreckles: e.target.checked })}
                  className="accent-[#f5b82e]"
                />
                Rosy freckles
              </label>
            </div>
          </div>
        )}

        <div className="flex justify-end border-t border-[#2e343e] px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[#f5b82e] px-4 py-2 text-sm font-semibold text-[#14171a] hover:bg-[#ffca4d] transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
