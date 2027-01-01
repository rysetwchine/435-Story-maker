export type LocationType =
  | 'farm_village'
  | 'market_town'
  | 'hut_home'
  | 'forest'
  | 'coastal_beach'
  | 'mountain_trail'
  | 'riverbank'
  | 'meadow'
  | 'city_street';

export type TimeOfDay =
  | 'dawn'
  | 'morning'
  | 'noon'
  | 'afternoon'
  | 'sunset'
  | 'dusk'
  | 'night';

export type WeatherCondition =
  | 'sunny'
  | 'clear'
  | 'breezy'
  | 'cloudy'
  | 'foggy'
  | 'rainy'
  | 'stormy'
  | 'starry';

export type SceneMood =
  | 'cheerful'
  | 'peaceful'
  | 'hopeful'
  | 'warm'
  | 'tired'
  | 'sad'
  | 'dramatic'
  | 'mysterious'
  | 'exciting'
  | 'magical';

export type SceneEnvironment = 'default' | 'palengke' | 'farm_field' | 'walk_home';

export type BackgroundId =
  | 'village_farm'
  | 'sunset_farm'
  | 'hut_interior'
  | 'town_market'
  | 'night_village';

export type CharacterExpression =
  | 'tired'
  | 'happy'
  | 'talking'
  | 'surprised'
  | 'sad'
  | 'determined'
  | 'sleeping';

export type CharacterPose =
  | 'digging'
  | 'idle'
  | 'walking'
  | 'waving'
  | 'thinking'
  | 'celebrating'
  | 'pointing'
  | 'carrying';

export type CharacterProp =
  | 'shovel'
  | 'basket'
  | 'bag'
  | 'book'
  | 'lantern'
  | 'broom'
  | 'coin'
  | 'none';

export type CharacterHat = 'straw' | 'cap' | 'none';

export type CameraMotion =
  | 'zoom_in'
  | 'zoom_out'
  | 'pan_left'
  | 'pan_right'
  | 'static';

export type WeatherEffect =
  | 'leaves'
  | 'fireflies'
  | 'sparkles'
  | 'rain'
  | 'sunbeams'
  | 'none';

export type SfxId =
  | 'none'
  | 'birds'
  | 'shovel_dig'
  | 'footsteps'
  | 'chime'
  | 'pop'
  | 'sigh'
  | 'gasp'
  | 'rooster'
  | 'coin'
  | 'applause'
  | 'night_crickets';

export type MusicPresetId =
  | 'none'
  | 'morning_acoustic'
  | 'playful_folk'
  | 'emotional_piano'
  | 'village_breeze'
  | 'night_lullaby';

export type VoiceName = 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr';

export type ObjectTransitionType =
  | 'none'
  | 'fill_to_empty'
  | 'empty_to_fill'
  | 'closed_to_open'
  | 'open_to_closed'
  | 'dim_to_bright'
  | 'bright_to_dim'
  | 'appear'
  | 'disappear';

export interface ObjectTransition {
  target: string;
  type: ObjectTransitionType;
  fromState?: string;
  toState?: string;
  description?: string;
}

export interface LineVisualCue {
  location: string;
  locationType: LocationType;
  timeOfDay: TimeOfDay;
  weatherCondition: WeatherCondition;
  mood: SceneMood;
  importantObjects: string[];
  visibleActions: string[];
  mentionsLocation?: boolean;
  mentionsTime?: boolean;
  mentionsWeather?: boolean;
  objectTransition?: ObjectTransition;
  expression?: CharacterExpression;
  pose?: CharacterPose;
  prop?: CharacterProp;
  weather?: WeatherEffect;
  sweatDrops?: boolean;
}

export interface CaptionChunk {
  text: string;
  startSec: number;
  endSec: number;
  visualCue?: LineVisualCue;
}

export interface CharacterStyle {
  skinTone: string;
  shirtColor: string;
  shortsColor: string;
  hat: CharacterHat;
  hasGlasses: boolean;
  hasFreckles: boolean;
  name: string;
  gender?: 'male' | 'female' | 'neutral';
  ageGroup?: 'child' | 'teen' | 'adult' | 'elder';
  role?: string;
}

export interface StorySettingAnalysis {
  worldSummary: string;
  regionStyle: string;
  overallMood: string;
  primaryLocations: string[];
  storyContextNotes?: string;
}

export interface StoryScene {
  id: string;
  title: string;
  narration: string;
  caption: string;
  captionChunks?: CaptionChunk[];
  durationSec: number;
  background: BackgroundId;
  /** Optional dedicated 3D environment resolved from the script (palengke / tilled farm field). */
  environment?: SceneEnvironment;
  // Analyzed setting metadata extracted from any pasted story
  location?: string;
  locationType?: LocationType;
  timeOfDay?: TimeOfDay;
  weatherCondition?: WeatherCondition;
  mood?: SceneMood;
  importantObjects?: string[];
  visibleActions?: string[];
  settingNotes?: string;
  expression: CharacterExpression;
  pose: CharacterPose;
  prop: CharacterProp;
  camera: CameraMotion;
  weather: WeatherEffect;
  sfx: SfxId;
  sfxDelaySec?: number;
  sweatDrops?: boolean;
  characterX?: number; // -0.3 to 0.3 normalized horizontal offset
  characterScale?: number; // 0.85 to 1.25
  characterOverride?: Partial<CharacterStyle>;
}

export interface VoiceTimingChunk {
  /** Speech start/end in seconds on the voice audio track. */
  startSec: number;
  endSec: number;
}

export interface VoiceTimingScene {
  /** Sentence speech interval in seconds on the voice audio track. */
  spokenStartSec: number;
  spokenEndSec: number;
  chunks: VoiceTimingChunk[];
}

export interface VoiceTiming {
  voiceDurationSec: number;
  /** Fingerprint of the scene/caption texts this timing was computed for. */
  signature: string;
  scenes: VoiceTimingScene[];
  source: 'auto' | 'sync';
}

export interface StoryProject {
  title: string;
  partLabel: string;
  language: string;
  fullText: string;
  settingAnalysis?: StorySettingAnalysis;
  character: CharacterStyle;
  scenes: StoryScene[];
  /** Absolute speech timestamps on the voice track (set when a voice file is loaded/synced). */
  voiceTiming?: VoiceTiming | null;
  /** 0-based part index when a long story is split into multiple parts. */
  partIndex?: number;
  /** Total number of parts in the story (1 for a single-part video). */
  partCount?: number;
}

/** Shared metadata that stays identical across all parts of a story. */
export interface StoryMeta {
  title: string;
  language: string;
  settingAnalysis?: StorySettingAnalysis;
  character: CharacterStyle;
}

/** One part of a story: its scenes, verbatim text and voice alignment. */
export interface StoryPart {
  id: string;
  partLabel: string;
  /** Verbatim narration text for this part only (used for voice generation). */
  text: string;
  scenes: StoryScene[];
  voiceTiming?: VoiceTiming | null;
  /** Each part has its own voice audio asset. */
  voice?: VoiceAsset | null;
  /** Estimated natural narration length (used for the ~1 min split preview). */
  estimatedSec?: number;
}

/** A part before it is applied to the studio (from the story analysis modal). */
export interface StoryDraftPart {
  partLabel: string;
  text: string;
  scenes: StoryScene[];
  estimatedSec?: number;
}

/** Everything the story analysis modal hands back to the studio. */
export interface StoryDraft {
  meta: StoryMeta;
  sourceText: string;
  parts: StoryDraftPart[];
}

export interface CustomSfxAsset {
  id: string;
  name: string;
  keyword: string;
  url: string;
  fileName: string;
}

export interface VoiceAsset {
  url: string;
  fileName: string;
  durationSec: number;
  source: 'upload' | 'ai';
  voiceName?: VoiceName;
}

export interface MusicAsset {
  presetId: MusicPresetId;
  customUrl?: string;
  customFileName?: string;
}

export interface BackgroundMeta {
  id: BackgroundId;
  label: string;
  src: string;
  fallbackGradient: [string, string, string];
  groundYRatio: number; // Where the character's feet land (0..1)
}
