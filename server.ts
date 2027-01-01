import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { validateStoryScenes } from './src/engine/storyText';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load secrets from .env.local first (per README), then .env as fallback.
dotenv.config({
  path: [path.join(__dirname, '.env.local'), path.join(__dirname, '.env')],
  quiet: true,
});

const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const HAS_GEMINI_API_KEY =
  GEMINI_API_KEY.length > 0 && GEMINI_API_KEY !== 'MY_GEMINI_API_KEY';
const MISSING_KEY_MESSAGE =
  'Gemini API key is not configured. Add GEMINI_API_KEY to .env.local in the 43dmaker-3d folder, then restart the app.';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// Shared Gemini client for text/JSON storyboard generation
const ai = new GoogleGenAI({
  apiKey: GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client required for TTS & audio transcription models
const audioAi = new GoogleGenAI({
  apiKey: GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const app = express();

app.use(express.json({ limit: '35mb' }));

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (!HAS_GEMINI_API_KEY) {
    return { status: 500, message: MISSING_KEY_MESSAGE };
  }
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return {
      status: 403,
      message: 'Gemini rejected the API key. Check GEMINI_API_KEY in .env.local and try again.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message: 'Rate limit reached. Please wait a moment or check your Gemini plan.',
    };
  }
  return { status: 500, message: raw || 'Upstream AI service failed.' };
}

function buildEvenChunks(text: string, durationSec: number) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const chunkSize = words.length <= 4 ? words.length : 3;
  const groups: string[] = [];
  for (let i = 0; i < words.length; i += chunkSize) {
    groups.push(words.slice(i, i + chunkSize).join(' '));
  }
  const totalWords = words.length;
  let cursor = 0;
  return groups.map((group, idx) => {
    const count = group.split(/\s+/).length;
    const share = (count / totalWords) * durationSec;
    const startSec = Number(cursor.toFixed(2));
    const endSec = Number((idx === groups.length - 1 ? durationSec : cursor + share).toFixed(2));
    cursor += share;
    return { text: group, startSec, endSec };
  });
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, hasApiKey: HAS_GEMINI_API_KEY });
});

const LOCATION_TYPES = new Set([
  'farm_village',
  'market_town',
  'hut_home',
  'forest',
  'coastal_beach',
  'mountain_trail',
  'riverbank',
  'meadow',
  'city_street',
]);

const TIMES_OF_DAY = new Set([
  'dawn',
  'morning',
  'noon',
  'afternoon',
  'sunset',
  'dusk',
  'night',
]);

const WEATHER_CONDITIONS = new Set([
  'sunny',
  'clear',
  'breezy',
  'cloudy',
  'foggy',
  'rainy',
  'stormy',
  'starry',
]);

const SCENE_MOODS = new Set([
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
]);

const BACKGROUND_IDS = new Set([
  'village_farm',
  'sunset_farm',
  'hut_interior',
  'town_market',
  'night_village',
]);

function deriveBackgroundFromAnalysis(
  locationType: string,
  timeOfDay: string,
  fallback: string
): string {
  if (timeOfDay === 'night' || timeOfDay === 'dusk') return 'night_village';
  if (timeOfDay === 'sunset') return 'sunset_farm';
  if (locationType === 'market_town' || locationType === 'city_street') return 'town_market';
  if (locationType === 'hut_home') return 'hut_interior';
  if (BACKGROUND_IDS.has(fallback)) return fallback;
  return 'village_farm';
}

function normalizeHexColor(value: unknown, fallback: string): string {
  const cleaned = String(value || '')
    .trim()
    .replace(/^0x/i, '#');
  if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) return cleaned;
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) return `#${cleaned}`;
  return fallback;
}

const VALID_POSES = new Set([
  'digging',
  'idle',
  'walking',
  'waving',
  'thinking',
  'celebrating',
  'pointing',
  'carrying',
]);
const VALID_EXPRESSIONS = new Set([
  'tired',
  'happy',
  'talking',
  'surprised',
  'sad',
  'determined',
  'sleeping',
]);
const VALID_PROPS = new Set([
  'shovel',
  'basket',
  'bag',
  'book',
  'lantern',
  'broom',
  'coin',
  'none',
]);
const VALID_WEATHER_FX = new Set([
  'leaves',
  'fireflies',
  'sparkles',
  'rain',
  'sunbeams',
  'none',
]);

const TRANSITION_TYPES = new Set([
  'none',
  'fill_to_empty',
  'empty_to_fill',
  'closed_to_open',
  'open_to_closed',
  'dim_to_bright',
  'bright_to_dim',
  'appear',
  'disappear',
]);

interface NormalizedTransition {
  target: string;
  type: string;
  fromState?: string;
  toState?: string;
  description?: string;
}

interface NormalizedLineCue {
  location: string;
  locationType: string;
  timeOfDay: string;
  weatherCondition: string;
  mood: string;
  importantObjects: string[];
  visibleActions: string[];
  expression: string;
  pose: string;
  prop: string;
  weather: string;
  sweatDrops: boolean;
  mentionsLocation: boolean;
  mentionsTime: boolean;
  mentionsWeather: boolean;
  objectTransition: NormalizedTransition;
}

function normalizeObjectTransition(raw: unknown): NormalizedTransition {
  if (!raw || typeof raw !== 'object') {
    return { target: '', type: 'none' };
  }
  const obj = raw as Record<string, unknown>;
  const rawType = String(obj.type || 'none').trim();
  const type = TRANSITION_TYPES.has(rawType) ? rawType : 'none';
  const target = String(obj.target || '').trim().slice(0, 60);
  if (type === 'none' || !target) {
    return { target: '', type: 'none' };
  }
  const fromState = obj.fromState ? String(obj.fromState).trim().slice(0, 40) : undefined;
  const toState = obj.toState ? String(obj.toState).trim().slice(0, 40) : undefined;
  const description = obj.description ? String(obj.description).trim().slice(0, 120) : undefined;
  return {
    target,
    type,
    ...(fromState ? { fromState } : {}),
    ...(toState ? { toState } : {}),
    ...(description ? { description } : {}),
  };
}

function normalizeLineCue(
  raw: Record<string, unknown> | undefined,
  fallback: Omit<NormalizedLineCue, 'mentionsLocation' | 'mentionsTime' | 'mentionsWeather' | 'objectTransition'>,
  isFirstGlobalLine = false
): NormalizedLineCue {
  if (!raw || typeof raw !== 'object') {
    return {
      ...fallback,
      mentionsLocation: isFirstGlobalLine,
      mentionsTime: isFirstGlobalLine,
      mentionsWeather: isFirstGlobalLine,
      objectTransition: { target: '', type: 'none' },
    };
  }
  const rawLoc = String(raw.locationType || fallback.locationType);
  const rawTime = String(raw.timeOfDay || fallback.timeOfDay);
  const rawWeather = String(raw.weatherCondition || fallback.weatherCondition);
  const rawMood = String(raw.mood || fallback.mood);
  const rawPose = String(raw.pose || fallback.pose);
  const rawExpr = String(raw.expression || fallback.expression);
  const rawProp = String(raw.prop || fallback.prop);
  const rawFx = String(raw.weather || fallback.weather);
  const weatherCondition = WEATHER_CONDITIONS.has(rawWeather)
    ? rawWeather
    : fallback.weatherCondition;

  const objs = Array.isArray(raw.importantObjects)
    ? raw.importantObjects.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 6)
    : fallback.importantObjects;
  const acts = Array.isArray(raw.visibleActions)
    ? raw.visibleActions.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 5)
    : fallback.visibleActions;

  const mentionsLocation = isFirstGlobalLine ? true : Boolean(raw.mentionsLocation);
  const mentionsTime = isFirstGlobalLine ? true : Boolean(raw.mentionsTime);
  const mentionsWeather = isFirstGlobalLine ? true : Boolean(raw.mentionsWeather);
  const objectTransition = normalizeObjectTransition(raw.objectTransition);

  return {
    location: String(raw.location || fallback.location).trim(),
    locationType: LOCATION_TYPES.has(rawLoc) ? rawLoc : fallback.locationType,
    timeOfDay: TIMES_OF_DAY.has(rawTime) ? rawTime : fallback.timeOfDay,
    weatherCondition,
    mood: SCENE_MOODS.has(rawMood) ? rawMood : fallback.mood,
    importantObjects: objs.length > 0 ? objs : fallback.importantObjects,
    visibleActions: acts.length > 0 ? acts : fallback.visibleActions,
    pose: VALID_POSES.has(rawPose) ? rawPose : fallback.pose,
    expression: VALID_EXPRESSIONS.has(rawExpr) ? rawExpr : fallback.expression,
    prop: VALID_PROPS.has(rawProp) ? rawProp : fallback.prop,
    weather:
      (weatherCondition === 'rainy' || weatherCondition === 'stormy') && rawFx === 'none'
        ? 'rain'
        : VALID_WEATHER_FX.has(rawFx)
          ? rawFx
          : fallback.weather,
    sweatDrops: typeof raw.sweatDrops === 'boolean' ? raw.sweatDrops : fallback.sweatDrops,
    mentionsLocation,
    mentionsTime,
    mentionsWeather,
    objectTransition,
  };
}

function applyContinuityChain(
  scenes: Array<{
    location?: string;
    locationType?: string;
    timeOfDay?: string;
    weatherCondition?: string;
    background?: string;
    weather?: string;
    captionChunks: Array<{ text: string; startSec: number; endSec: number; visualCue?: NormalizedLineCue }>;
  }>
) {
  let prevCue: NormalizedLineCue | null = null;
  for (const scene of scenes) {
    for (const chunk of scene.captionChunks) {
      if (!chunk.visualCue) continue;
      const cue = chunk.visualCue;
      if (prevCue) {
        if (!cue.mentionsLocation) {
          cue.location = prevCue.location;
          cue.locationType = prevCue.locationType;
        }
        if (!cue.mentionsTime) {
          cue.timeOfDay = prevCue.timeOfDay;
        }
        if (!cue.mentionsWeather) {
          cue.weatherCondition = prevCue.weatherCondition;
          if (
            (prevCue.weatherCondition === 'rainy' || prevCue.weatherCondition === 'stormy') &&
            cue.weather === 'none'
          ) {
            cue.weather = 'rain';
          } else if (
            prevCue.weatherCondition !== 'rainy' &&
            prevCue.weatherCondition !== 'stormy' &&
            cue.weather === 'rain'
          ) {
            cue.weather = prevCue.weather;
          }
        }
      } else {
        cue.mentionsLocation = true;
        cue.mentionsTime = true;
        cue.mentionsWeather = true;
      }
      prevCue = cue;
    }
    const firstCue = scene.captionChunks.find((c) => c.visualCue)?.visualCue;
    if (firstCue) {
      scene.location = firstCue.location;
      scene.locationType = firstCue.locationType;
      scene.timeOfDay = firstCue.timeOfDay;
      scene.weatherCondition = firstCue.weatherCondition;
      scene.weather = firstCue.weather;
      if ('background' in scene) {
        scene.background = deriveBackgroundFromAnalysis(
          firstCue.locationType,
          firstCue.timeOfDay,
          String(scene.background || '')
        );
      }
    }
  }
}

const LINE_CUE_SCHEMA = {
  type: 'object',
  properties: {
    text: { type: 'string', description: 'Exact 2-5 word spoken caption chunk in original language' },
    weight: { type: 'number', description: 'Relative speaking duration weight (e.g. 1 to 3)' },
    location: { type: 'string', description: 'Exact location shown during THIS spoken line' },
    locationType: {
      type: 'string',
      enum: [
        'farm_village',
        'market_town',
        'hut_home',
        'forest',
        'coastal_beach',
        'mountain_trail',
        'riverbank',
        'meadow',
        'city_street',
      ],
    },
    timeOfDay: {
      type: 'string',
      enum: ['dawn', 'morning', 'noon', 'afternoon', 'sunset', 'dusk', 'night'],
    },
    weatherCondition: {
      type: 'string',
      enum: ['sunny', 'clear', 'breezy', 'cloudy', 'foggy', 'rainy', 'stormy', 'starry'],
    },
    mood: {
      type: 'string',
      enum: [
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
      ],
    },
    importantObjects: {
      type: 'array',
      items: { type: 'string' },
      description: 'Objects that MUST be visible during THIS spoken line',
    },
    visibleActions: {
      type: 'array',
      items: { type: 'string' },
      description: 'Actions that MUST be visible during THIS spoken line',
    },
    pose: {
      type: 'string',
      enum: ['digging', 'idle', 'walking', 'waving', 'thinking', 'celebrating', 'pointing', 'carrying'],
    },
    expression: {
      type: 'string',
      enum: ['tired', 'happy', 'talking', 'surprised', 'sad', 'determined', 'sleeping'],
    },
    prop: {
      type: 'string',
      enum: ['shovel', 'basket', 'bag', 'book', 'lantern', 'broom', 'coin', 'none'],
    },
    weather: {
      type: 'string',
      enum: ['leaves', 'fireflies', 'sparkles', 'rain', 'sunbeams', 'none'],
    },
    sweatDrops: { type: 'boolean' },
    mentionsLocation: {
      type: 'boolean',
      description:
        'true ONLY if this line explicitly mentions or moves to a place/location (or is the very first line of the story). Set false to keep the previous line location.',
    },
    mentionsTime: {
      type: 'boolean',
      description:
        'true ONLY if this line explicitly mentions or changes the time of day (or is the very first line of the story). Set false to keep the previous line timeOfDay.',
    },
    mentionsWeather: {
      type: 'boolean',
      description:
        'true ONLY if this line explicitly mentions or changes the weather (or is the very first line of the story). Set false to keep the previous line weatherCondition.',
    },
    objectTransition: {
      type: 'object',
      description:
        'Visible state change happening during THIS line (e.g., basket going full to empty, chest opening, fire dimming, coins appearing). Use type "none" and empty target if no state change happens.',
      properties: {
        target: { type: 'string', description: 'Object changing state, e.g. "mango basket", "treasure chest", "campfire", "flowers", "lantern"' },
        type: {
          type: 'string',
          enum: [
            'none',
            'fill_to_empty',
            'empty_to_fill',
            'closed_to_open',
            'open_to_closed',
            'dim_to_bright',
            'bright_to_dim',
            'appear',
            'disappear',
          ],
        },
        fromState: { type: 'string', description: 'Short starting state label, e.g. "full"' },
        toState: { type: 'string', description: 'Short ending state label, e.g. "empty"' },
        description: { type: 'string', description: 'Short visual transition summary, e.g. "mangoes disappear from the basket"' },
      },
      required: ['target', 'type', 'fromState', 'toState', 'description'],
    },
  },
  required: [
    'text',
    'weight',
    'location',
    'locationType',
    'timeOfDay',
    'weatherCondition',
    'mood',
    'importantObjects',
    'visibleActions',
    'pose',
    'expression',
    'prop',
    'weather',
    'sweatDrops',
    'mentionsLocation',
    'mentionsTime',
    'mentionsWeather',
    'objectTransition',
  ],
};

app.post('/api/story/storyboard', async (req, res) => {
  if (!HAS_GEMINI_API_KEY) {
    res.status(500).json({ error: MISSING_KEY_MESSAGE });
    return;
  }
  const story = typeof req.body?.story === 'string' ? req.body.story.trim() : '';
  const partLabel =
    typeof req.body?.partLabel === 'string' && req.body.partLabel.trim()
      ? req.body.partLabel.trim().toUpperCase().slice(0, 18)
      : 'PART 1';
  const targetDurationSec = Number(req.body?.targetDurationSec || 0);

  if (story.length < 10) {
    res.status(400).json({ error: 'Please paste a story with at least a short sentence.' });
    return;
  }

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        'You are a story analyst and 3D animation director for short 9:16 vertical animated story videos. STEP 1: Read the ENTIRE story first-whether written in Filipino/Tagalog, English, or Taglish-so you completely understand the full context, timeline, cultural setting, idioms, time shifts (umaga, tanghali, hapon, takipsilim, gabi, madaling-araw), weather shifts (maaraw, maulan, bagyo, mahangin, maulap, hamog), locations (baryo, bukid, palengke, bahay kubo, tabing-ilog, dagat, kagubatan, bundok, lungsod, paaralan, simbahan, ospital, etc.), and actions. NEVER translate the narration or captions; preserve the exact original wording. STEP 2: Identify the MAIN CHARACTER from the story (name, gender, age group, role/job, personality) and design the "character" to MATCH that protagonist exactly (choose fitting name, skinTone, shirtColor, shortsColor, hat, hasGlasses, hasFreckles, gender, ageGroup, role). Do NOT reuse a default farmer unless the story is actually about a farmer. A new/different story must produce a different character. STEP 3: Split the story chronologically into scenes. The number of scenes is NOT capped: create as many scenes as needed so the ENTIRE story is covered (usually one or two complete sentences per scene, roughly 3 to 7 seconds each). CRITICAL EXACTNESS RULE: The concatenation of all scenes narration fields, in order, MUST reproduce the pasted story exactly, word for word (only whitespace/newlines between scenes may be normalized). NEVER summarize, shorten, omit, paraphrase, add, or translate any word. Every scene narration must be a contiguous verbatim slice of the original story and must end at a sentence boundary, never mid-sentence. For EACH scene pick a locationType/location that matches what the story describes at that moment (change locations when the story moves; do NOT keep every scene in the same farm/village if the story goes elsewhere; use the full range of location types). STEP 4: Within EVERY scene, split the narration into short 2-5 word caption/narration lines (chunks[]). The chunks[].text values of a scene, joined in order, MUST reproduce that scene narration exactly, word for word (never omit or reword words). For EACH individual chunk decide the exact location, locationType, timeOfDay, weatherCondition, mood, importantObjects, visibleActions, pose, expression, prop, weather particle effect, and sweatDrops. RULE A (SHOW WHAT THE LINE DESCRIBES): Whenever a line describes a visible change in an object or scene state (e.g., mangoes/goods quickly ran out or sold out -> target "mango basket", type "fill_to_empty", fromState "full", toState "empty"; gathered/harvested/filled -> "empty_to_fill"; opened a chest/box/door -> "closed_to_open"; closed -> "open_to_closed"; lit a fire/lamp or sun rose -> "dim_to_bright"; fire died or lights went out -> "bright_to_dim"; found/noticed/received something -> "appear"; lost/faded/left -> "disappear"), populate objectTransition with that exact transition (and set matching prop like "basket" or "lantern" when held). Otherwise set objectTransition.type to "none" and empty target. RULE B (CONTINUITY): Only set mentionsLocation=true, mentionsTime=true, or mentionsWeather=true when that line explicitly states or changes the place, time of day, or weather (or on the very first line of the story). Whenever a line does NOT mention a place, time, or weather, set the corresponding flag to false and COPY the exact value from the previous line-never change the background randomly! RULE C (LOGICAL CONSISTENCY): Never add objects or weather that contradict the story narration. RULE D (STORY MATCH): The main character and every scene place must clearly reflect THIS story. RULE E (MULTIPLE CHARACTERS): If the story has different characters (babae, lalaki, bata, matandang babae/lola, matandang lalaki/lolo, etc.), set the main "character" to the primary protagonist, and for any scene focused on a different character set "characterOverride" with that character exact name/gender/ageGroup/role/colors/hat/glasses so the on-screen character changes to match.',
      input: `Read this entire story first (Filipino, English, or Taglish), summarize its full context, then split it into scenes and per-line caption visual cues for ${partLabel}.${
        targetDurationSec > 2
          ? ` Cover every word verbatim and make the total durationSec across all scenes sum closely to ${targetDurationSec.toFixed(1)} seconds.`
          : ' Cover every word verbatim. Estimate natural narration durationSec for each scene (typically 3.2 to 6.5s; longer stories simply get more scenes, never drop text).'
      }\n\nStory:\n${story}`,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            language: {
              type: 'string',
              description: 'Detected story language, e.g. Filipino, English, or Taglish',
            },
            settingAnalysis: {
              type: 'object',
              properties: {
                worldSummary: {
                  type: 'string',
                  description: 'Short 1-2 sentence overview of the full story world and progression.',
                },
                regionStyle: {
                  type: 'string',
                  description: 'Cultural or environmental style matching the story.',
                },
                overallMood: { type: 'string' },
                primaryLocations: {
                  type: 'array',
                  items: { type: 'string' },
                },
                storyContextNotes: {
                  type: 'string',
                  description: 'Key context notes from reading the whole story (time progression, key props, mood arc).',
                },
              },
              required: ['worldSummary', 'regionStyle', 'overallMood', 'primaryLocations', 'storyContextNotes'],
            },
            character: {
              type: 'object',
              properties: {
                name: { type: 'string', description: 'The main character name from the story (or a fitting name).' },
                gender: { type: 'string', enum: ['male', 'female', 'neutral'], description: 'Matches the story protagonist.' },
                ageGroup: { type: 'string', enum: ['child', 'teen', 'adult', 'elder'], description: 'Matches the story protagonist.' },
                role: { type: 'string', description: 'Role/job/archetype from the story (e.g., farmer, student, fisherman, vendor, mother, king).' },
                skinTone: { type: 'string', description: 'Hex color like #a46f4e' },
                shirtColor: { type: 'string', description: 'Hex color like #b4855c' },
                shortsColor: { type: 'string', description: 'Hex color like #7a6855' },
                hat: { type: 'string', enum: ['straw', 'cap', 'none'] },
                hasGlasses: { type: 'boolean' },
                hasFreckles: { type: 'boolean' },
              },
              required: ['name', 'gender', 'ageGroup', 'role', 'skinTone', 'shirtColor', 'shortsColor', 'hat', 'hasGlasses', 'hasFreckles'],
            },
            scenes: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  narration: { type: 'string', description: 'Exact contiguous verbatim slice of the pasted story for this scene (never summarize, omit, or rewrite); must end at a sentence boundary.' },
                  caption: { type: 'string', description: 'Short punchy 2-4 word caption in the story language' },
                  durationSec: { type: 'number' },
                  location: {
                    type: 'string',
                    description: 'Descriptive scene location matching the story (e.g., rural rice paddy road, rainy town market, starry riverbank).',
                  },
                  locationType: {
                    type: 'string',
                    enum: [
                      'farm_village',
                      'market_town',
                      'hut_home',
                      'forest',
                      'coastal_beach',
                      'mountain_trail',
                      'riverbank',
                      'meadow',
                      'city_street',
                    ],
                  },
                  timeOfDay: {
                    type: 'string',
                    enum: ['dawn', 'morning', 'noon', 'afternoon', 'sunset', 'dusk', 'night'],
                  },
                  weatherCondition: {
                    type: 'string',
                    enum: ['sunny', 'clear', 'breezy', 'cloudy', 'foggy', 'rainy', 'stormy', 'starry'],
                  },
                  mood: {
                    type: 'string',
                    enum: [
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
                    ],
                  },
                  importantObjects: {
                    type: 'array',
                    items: { type: 'string' },
                    description: '2-6 concrete key visual objects belonging in this scene.',
                  },
                  visibleActions: {
                    type: 'array',
                    items: { type: 'string' },
                    description: '2-4 key actions happening in this scene.',
                  },
                  settingNotes: {
                    type: 'string',
                    description: 'One short visual cue describing how the background should feel.',
                  },
                  chunks: {
                    type: 'array',
                    items: LINE_CUE_SCHEMA,
                    description: 'Ordered 2-5 word caption/narration lines for this scene, each with its exact visual setting, objects, and actions. Their text values joined in order must reproduce this scene narration exactly, word for word.',
                  },
                  background: {
                    type: 'string',
                    enum: ['village_farm', 'sunset_farm', 'hut_interior', 'town_market', 'night_village'],
                  },
                  expression: {
                    type: 'string',
                    enum: ['tired', 'happy', 'talking', 'surprised', 'sad', 'determined', 'sleeping'],
                  },
                  pose: {
                    type: 'string',
                    enum: ['digging', 'idle', 'walking', 'waving', 'thinking', 'celebrating', 'pointing', 'carrying'],
                  },
                  prop: {
                    type: 'string',
                    enum: ['shovel', 'basket', 'bag', 'book', 'lantern', 'broom', 'coin', 'none'],
                  },
                  camera: {
                    type: 'string',
                    enum: ['zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'static'],
                  },
                  weather: {
                    type: 'string',
                    enum: ['leaves', 'fireflies', 'sparkles', 'rain', 'sunbeams', 'none'],
                  },
                  sfx: {
                    type: 'string',
                    enum: [
                      'none',
                      'birds',
                      'shovel_dig',
                      'footsteps',
                      'chime',
                      'pop',
                      'sigh',
                      'gasp',
                      'rooster',
                      'coin',
                      'applause',
                      'night_crickets',
                    ],
                  },
                  sweatDrops: { type: 'boolean' },
                  characterX: { type: 'number', description: 'Between -0.18 and 0.18' },
                  characterOverride: {
                    type: 'object',
                    description: 'Use when the on-screen focus character for THIS scene differs from the main character (e.g., lola, lolo, bata, ibang tao). Include name, gender, ageGroup, role, skinTone, shirtColor, shortsColor, hat, hasGlasses, hasFreckles.',
                    properties: {
                      name: { type: 'string' },
                      gender: { type: 'string', enum: ['male', 'female', 'neutral'] },
                      ageGroup: { type: 'string', enum: ['child', 'teen', 'adult', 'elder'] },
                      role: { type: 'string' },
                      skinTone: { type: 'string' },
                      shirtColor: { type: 'string' },
                      shortsColor: { type: 'string' },
                      hat: { type: 'string', enum: ['straw', 'cap', 'none'] },
                      hasGlasses: { type: 'boolean' },
                      hasFreckles: { type: 'boolean' },
                    },
                  },
                },
                required: [
                  'title',
                  'narration',
                  'caption',
                  'durationSec',
                  'location',
                  'locationType',
                  'timeOfDay',
                  'weatherCondition',
                  'mood',
                  'importantObjects',
                  'visibleActions',
                  'chunks',
                  'background',
                  'expression',
                  'pose',
                  'prop',
                  'camera',
                  'weather',
                  'sfx',
                  'sweatDrops',
                ],
              },
            },
          },
          required: ['title', 'language', 'settingAnalysis', 'character', 'scenes'],
        },
      },
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
    const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes : [];
    const rawCheck = validateStoryScenes(
      story,
      rawScenes.map((s: Record<string, unknown>) => ({
        narration: String(s?.narration || s?.caption || '').trim(),
        captionChunks: Array.isArray(s?.chunks)
          ? (s.chunks as Array<Record<string, unknown>>).map((c) => ({
              text: String(c?.text || ''),
            }))
          : undefined,
      }))
    );
    if (!rawCheck.ok) {
      res.status(422).json({
        error: `The generated scenes do not match your pasted story exactly. ${rawCheck.errors
          .slice(0, 3)
          .join(' · ')} Please run Analyze again.`,
      });
      return;
    }
    const scenes = (Array.isArray(parsed.scenes) ? parsed.scenes : []).map(
      (s: Record<string, unknown>, idx: number) => {
        const durationSec = Math.max(2.2, Math.min(12, Number(s.durationSec) || 4.2));
        const narration = String(s.narration || s.caption || '').trim();
        const rawLocType = String(s.locationType || 'farm_village');
        const locationType = LOCATION_TYPES.has(rawLocType) ? rawLocType : 'farm_village';
        const rawTime = String(s.timeOfDay || 'morning');
        const timeOfDay = TIMES_OF_DAY.has(rawTime) ? rawTime : 'morning';
        const rawWeather = String(s.weatherCondition || 'sunny');
        const weatherCondition = WEATHER_CONDITIONS.has(rawWeather) ? rawWeather : 'sunny';
        const rawMood = String(s.mood || 'peaceful');
        const mood = SCENE_MOODS.has(rawMood) ? rawMood : 'peaceful';
        const rawObjects = Array.isArray(s.importantObjects) ? s.importantObjects : [];
        const importantObjects = rawObjects
          .map((item) => String(item || '').trim())
          .filter(Boolean)
          .slice(0, 8);
        const rawActions = Array.isArray(s.visibleActions) ? s.visibleActions : [];
        const visibleActions = rawActions
          .map((item) => String(item || '').trim())
          .filter(Boolean)
          .slice(0, 6);
        const derivedBg = deriveBackgroundFromAnalysis(
          locationType,
          timeOfDay,
          String(s.background || '')
        );
        const weatherEffect =
          (weatherCondition === 'rainy' || weatherCondition === 'stormy') &&
          String(s.weather || '') === 'none'
            ? 'rain'
            : String(s.weather || 'leaves');
        const sceneLocation = String(s.location || 'Village path').trim();
        const sceneExpr = String(s.expression || 'talking');
        const scenePose = String(s.pose || 'idle');
        const sceneProp = String(s.prop || 'none');
        const sceneSweat = Boolean(s.sweatDrops);

        const baseCue = {
          location: sceneLocation,
          locationType,
          timeOfDay,
          weatherCondition,
          mood,
          importantObjects,
          visibleActions,
          expression: sceneExpr,
          pose: scenePose,
          prop: sceneProp,
          weather: weatherEffect,
          sweatDrops: sceneSweat,
        };

        const rawChunks = Array.isArray(s.chunks) ? (s.chunks as Array<Record<string, unknown>>) : [];
        let captionChunks;
        if (rawChunks.length > 0) {
          const totalWeight = rawChunks.reduce(
            (sum, c) => sum + Math.max(0.2, Number(c.weight) || 1),
            0
          );
          let cursor = 0;
          captionChunks = rawChunks.map((c, cIdx) => {
            const w = Math.max(0.2, Number(c.weight) || 1);
            const d = (w / (totalWeight || 1)) * durationSec;
            const startSec = Number(cursor.toFixed(2));
            const endSec = Number((cIdx === rawChunks.length - 1 ? durationSec : cursor + d).toFixed(2));
            cursor += d;
            return {
              text: String(c.text || '').trim(),
              startSec,
              endSec,
              visualCue: normalizeLineCue(c, baseCue, idx === 0 && cIdx === 0),
            };
          });
        } else {
          captionChunks = buildEvenChunks(narration || String(s.caption || ''), durationSec).map(
            (ch, cIdx) => ({
              ...ch,
              visualCue: {
                ...baseCue,
                mentionsLocation: idx === 0 && cIdx === 0,
                mentionsTime: idx === 0 && cIdx === 0,
                mentionsWeather: idx === 0 && cIdx === 0,
                objectTransition: { target: '', type: 'none' },
              },
            })
          );
        }

        const co = (s.characterOverride && typeof s.characterOverride === 'object') ? (s.characterOverride as Record<string, unknown>) : null;
        const characterOverride = co ? {
          name: co.name ? String(co.name) : undefined,
          gender: (['male','female','neutral'].includes(String(co.gender)) ? String(co.gender) : undefined) as any,
          ageGroup: (['child','teen','adult','elder'].includes(String(co.ageGroup)) ? String(co.ageGroup) : undefined) as any,
          role: co.role ? String(co.role).slice(0, 40) : undefined,
          skinTone: co.skinTone ? normalizeHexColor(co.skinTone, '#a46f4e') : undefined,
          shirtColor: co.shirtColor ? normalizeHexColor(co.shirtColor, '#b4855c') : undefined,
          shortsColor: co.shortsColor ? normalizeHexColor(co.shortsColor, '#776657') : undefined,
          hat: (['straw','cap','none'].includes(String(co.hat)) ? String(co.hat) : undefined) as any,
          hasGlasses: typeof co.hasGlasses === 'boolean' ? co.hasGlasses : undefined,
          hasFreckles: typeof co.hasFreckles === 'boolean' ? co.hasFreckles : undefined,
        } : undefined;

        return {
          id: `scene-${Date.now()}-${idx}`,
          title: String(s.title || `Scene ${idx + 1}`),
          narration,
          caption: String(s.caption || narration.split(/\s+/).slice(0, 3).join(' ')),
          captionChunks,
          durationSec,
          background: derivedBg,
          location: sceneLocation,
          locationType,
          timeOfDay,
          weatherCondition,
          mood,
          importantObjects,
          visibleActions,
          settingNotes: s.settingNotes ? String(s.settingNotes).trim() : undefined,
          expression: sceneExpr,
          pose: scenePose,
          prop: sceneProp,
          camera: s.camera || 'zoom_in',
          weather: weatherEffect,
          sfx: s.sfx || 'none',
          sfxDelaySec: 0.25,
          sweatDrops: sceneSweat,
          characterX:
            typeof s.characterX === 'number' ? Math.max(-0.2, Math.min(0.2, s.characterX)) : 0,
          characterScale: 1,
          ...(characterOverride && Object.values(characterOverride).some(v => v !== undefined) ? { characterOverride } : {}),
        };
      }
    );

    if (scenes.length === 0) {
      throw new Error('Could not extract scenes from the story.');
    }

    const finalCheck = validateStoryScenes(story, scenes);
    if (!finalCheck.ok) {
      res.status(422).json({
        error: `The generated scenes do not match your pasted story exactly. ${finalCheck.errors
          .slice(0, 3)
          .join(' · ')} Please run Analyze again.`,
      });
      return;
    }

    applyContinuityChain(scenes);

    const sa = parsed.settingAnalysis as Record<string, unknown> | undefined;
    const primaryLocations = Array.isArray(sa?.primaryLocations)
      ? sa!.primaryLocations.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 6)
      : Array.from(new Set(scenes.map((sc: { location: string }) => sc.location))).slice(0, 6);

    res.json({
      title: String(parsed.title || 'Untitled Story'),
      partLabel,
      language: String(parsed.language || 'English'),
      fullText: story,
      settingAnalysis: {
        worldSummary: String(
          sa?.worldSummary || '3D cartoon setting generated from the pasted story.'
        ).trim(),
        regionStyle: String(sa?.regionStyle || 'Storybook rural village').trim(),
        overallMood: String(sa?.overallMood || scenes[0].mood || 'peaceful').trim(),
        primaryLocations,
        storyContextNotes: sa?.storyContextNotes ? String(sa.storyContextNotes).trim() : undefined,
      },
      character: {
        name: String(parsed.character?.name || 'Juan'),
        gender: (['male','female','neutral'].includes(String(parsed.character?.gender)) ? String(parsed.character?.gender) : 'neutral') as 'male'|'female'|'neutral',
        ageGroup: (['child','teen','adult','elder'].includes(String(parsed.character?.ageGroup)) ? String(parsed.character?.ageGroup) : 'adult') as 'child'|'teen'|'adult'|'elder',
        role: String(parsed.character?.role || 'character').slice(0, 40),
        skinTone: normalizeHexColor(parsed.character?.skinTone, '#a46f4e'),
        shirtColor: normalizeHexColor(parsed.character?.shirtColor, '#b4855c'),
        shortsColor: normalizeHexColor(parsed.character?.shortsColor, '#776657'),
        hat: (['straw','cap','none'].includes(String(parsed.character?.hat)) ? String(parsed.character?.hat) : 'none') as 'straw'|'cap'|'none',
        hasGlasses: Boolean(parsed.character?.hasGlasses),
        hasFreckles: Boolean(parsed.character?.hasFreckles),
      },
      scenes,
    });
  } catch (err) {
    console.error('[story/storyboard] error:', err);
    const { status, message } = formatGeminiError(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/voice/synthesize', async (req, res) => {
  if (!HAS_GEMINI_API_KEY) {
    res.status(500).json({ error: MISSING_KEY_MESSAGE });
    return;
  }
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  const voice = typeof req.body?.voice === 'string' ? req.body.voice : 'Puck';
  const style =
    typeof req.body?.style === 'string' && req.body.style.trim()
      ? req.body.style.trim()
      : 'Warm, engaging animated storyteller with expressive natural pacing';
  const allowedVoices = new Set(['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr']);
  const safeVoice = allowedVoices.has(voice) ? voice : 'Puck';

  if (!text) {
    res.status(400).json({ error: 'Story text is required to generate narration.' });
    return;
  }
  if (text.length > 3500) {
    res.status(400).json({
      error: `Narration text is too long for one voice request (${text.length} characters; max 3500). Shorten or split this part first.`,
    });
    return;
  }

  try {
    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text,
          annotations: [
            {
              type: 'speech_metadata',
              style,
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            voice: safeVoice,
          },
        ],
      },
      store: false,
    });

    const audio = interaction.output_audio;
    if (!audio?.data) {
      throw new Error('Voice generator did not return audio data.');
    }

    res.json({
      audioBase64: audio.data,
      mimeType: audio.mime_type || 'audio/wav',
      voice: safeVoice,
    });
  } catch (err) {
    console.error('[voice/synthesize] error:', err);
    const { status, message } = formatGeminiError(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/voice/sync', async (req, res) => {
  if (!HAS_GEMINI_API_KEY) {
    res.status(500).json({ error: MISSING_KEY_MESSAGE });
    return;
  }
  const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : '';
  const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType : 'audio/mp3';
  const durationSec = Math.max(1, Number(req.body?.durationSec) || 10);
  const existingScenes = Array.isArray(req.body?.scenes) ? req.body.scenes : [];

  if (!audioBase64) {
    res.status(400).json({ error: 'Audio data is required to transcribe and sync.' });
    return;
  }

  try {
    const transcribeRes = await audioAi.interactions.create({
      model: 'gemini-3.5-transcribe',
      input: [
        {
          type: 'audio',
          data: audioBase64,
          mime_type: mimeType,
        },
        {
          type: 'text',
          text: 'Transcribe this narration accurately in its original spoken language. Return only the spoken words.',
        },
      ],
      store: false,
    });

    const transcript = transcribeRes.output_text?.trim() || '';
    if (!transcript) {
      throw new Error('No speech was detected in the audio file.');
    }

    // Fit EVERY scene of the current part — no fixed upper cap.
    const sceneCount = Math.max(1, existingScenes.length || 5);
    const alignRes = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        'First read the ENTIRE voiceover transcript (whether Filipino/Tagalog, English, or Taglish) so you understand the full context, timeline, weather, mood, locations, objects, and actions. Then divide the transcript sequentially across the given scene slots so durationSec sums to the exact audio duration. Keep exact original spoken words (no translation). For EVERY caption chunk inside chunks[], decide the exact location, locationType, timeOfDay, weatherCondition, mood, importantObjects, visibleActions, pose, expression, prop, weather particle effect, and sweatDrops. Pick locations that MATCH the story and CHANGE them when the story moves (use the full range of location types; do not keep everything in the same place if the story goes elsewhere). RULE A (SHOW WHAT THE LINE DESCRIBES): Populate objectTransition whenever a line describes a visible state change (fill_to_empty when something runs out/sells out, empty_to_fill when filled/harvested, closed_to_open, open_to_closed, dim_to_bright, bright_to_dim, appear, disappear); otherwise set type "none" and empty target. RULE B (CONTINUITY): Set mentionsLocation, mentionsTime, and mentionsWeather to true ONLY when that line explicitly states or changes place, time, or weather (or on the very first line); otherwise set them to false and keep the previous line value. RULE C: Match this story actual settings and actions.',
      input: `Audio duration: ${durationSec.toFixed(2)} seconds.\nNumber of scenes: ${sceneCount}. You MUST return exactly ${sceneCount} segments (one per scene slot) so every scene of the part is covered.\nExisting scene hints: ${JSON.stringify(
        existingScenes.map(
          (s: {
            title?: string;
            location?: string;
            locationType?: string;
            timeOfDay?: string;
            weatherCondition?: string;
            mood?: string;
            pose?: string;
          }) => ({
            title: s.title,
            location: s.location,
            locationType: s.locationType,
            timeOfDay: s.timeOfDay,
            weatherCondition: s.weatherCondition,
            mood: s.mood,
            pose: s.pose,
          })
        )
      )}\n\nTranscript:\n${transcript}`,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            segments: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  narration: { type: 'string' },
                  caption: { type: 'string' },
                  durationSec: { type: 'number' },
                  chunks: {
                    type: 'array',
                    items: LINE_CUE_SCHEMA,
                  },
                },
                required: ['narration', 'caption', 'durationSec', 'chunks'],
              },
            },
          },
          required: ['segments'],
        },
      },
    });

    const parsed = JSON.parse(alignRes.output_text?.trim() || '{}');
    const rawSegments = Array.isArray(parsed.segments) ? parsed.segments : [];
    if (existingScenes.length > 0 && rawSegments.length !== existingScenes.length) {
      res.status(422).json({
        error: `Sync returned ${rawSegments.length} scene segments but this part has ${existingScenes.length} scenes. Please try Sync again.`,
      });
      return;
    }
    const totalRaw = rawSegments.reduce(
      (sum: number, seg: { durationSec?: number }) => sum + Math.max(0.5, Number(seg.durationSec) || 1),
      0
    );

    const normalized = rawSegments.map((seg: Record<string, unknown>, segIdx: number) => {
      const existing = (existingScenes[segIdx] || {}) as Record<string, unknown>;
      const segDur = (Math.max(0.5, Number(seg.durationSec) || 1) / (totalRaw || 1)) * durationSec;
      const chunksRaw = Array.isArray(seg.chunks) ? (seg.chunks as Array<Record<string, unknown>>) : [];
      const fallbackCue = {
        location: String(existing.location || 'Village path'),
        locationType: String(existing.locationType || 'farm_village'),
        timeOfDay: String(existing.timeOfDay || 'morning'),
        weatherCondition: String(existing.weatherCondition || 'sunny'),
        mood: String(existing.mood || 'peaceful'),
        importantObjects: Array.isArray(existing.importantObjects)
          ? existing.importantObjects.map((x) => String(x))
          : [],
        visibleActions: Array.isArray(existing.visibleActions)
          ? existing.visibleActions.map((x) => String(x))
          : [],
        expression: String(existing.expression || 'talking'),
        pose: String(existing.pose || 'idle'),
        prop: String(existing.prop || 'none'),
        weather: String(existing.weather || 'leaves'),
        sweatDrops: Boolean(existing.sweatDrops),
      };
      const totalWeight = chunksRaw.reduce(
        (sum, c) => sum + Math.max(0.2, Number(c.weight) || 1),
        0
      );
      let cursor = 0;
      const captionChunks =
        chunksRaw.length > 0
          ? chunksRaw.map((c, idx) => {
              const w = Math.max(0.2, Number(c.weight) || 1);
              const d = (w / (totalWeight || 1)) * segDur;
              const startSec = Number(cursor.toFixed(2));
              const endSec = Number((idx === chunksRaw.length - 1 ? segDur : cursor + d).toFixed(2));
              cursor += d;
              return {
                text: String(c.text || ''),
                startSec,
                endSec,
                visualCue: normalizeLineCue(c, fallbackCue, segIdx === 0 && idx === 0),
              };
            })
          : buildEvenChunks(String(seg.narration || seg.caption || ''), segDur).map((ch, idx) => ({
              ...ch,
              visualCue: {
                ...fallbackCue,
                mentionsLocation: segIdx === 0 && idx === 0,
                mentionsTime: segIdx === 0 && idx === 0,
                mentionsWeather: segIdx === 0 && idx === 0,
                objectTransition: { target: '', type: 'none' },
              },
            }));

      const firstCue = captionChunks[0]?.visualCue || fallbackCue;
      return {
        narration: String(seg.narration || ''),
        caption: String(seg.caption || ''),
        durationSec: Number(segDur.toFixed(2)),
        captionChunks,
        location: String(firstCue.location || fallbackCue.location),
        locationType: String(firstCue.locationType || fallbackCue.locationType),
        timeOfDay: String(firstCue.timeOfDay || fallbackCue.timeOfDay),
        weatherCondition: String(firstCue.weatherCondition || fallbackCue.weatherCondition),
        mood: String(firstCue.mood || fallbackCue.mood),
        importantObjects: Array.isArray(firstCue.importantObjects) ? firstCue.importantObjects : fallbackCue.importantObjects,
        visibleActions: Array.isArray(firstCue.visibleActions) ? firstCue.visibleActions : fallbackCue.visibleActions,
        expression: String((firstCue as any).expression || fallbackCue.expression),
        pose: String((firstCue as any).pose || fallbackCue.pose),
        prop: String((firstCue as any).prop || fallbackCue.prop),
        weather: String((firstCue as any).weather || fallbackCue.weather),
        sweatDrops: Boolean((firstCue as any).sweatDrops),
        background: deriveBackgroundFromAnalysis(String(firstCue.locationType || fallbackCue.locationType), String(firstCue.timeOfDay || fallbackCue.timeOfDay), String((existing as any).background || 'village_farm')),
      };
    });

    applyContinuityChain(normalized);

    res.json({ transcript, segments: normalized });
  } catch (err) {
    console.error('[voice/sync] error:', err);
    const { status, message } = formatGeminiError(err);
    res.status(status).json({ error: message });
  }
});

async function startServer() {
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, '../dist');
    const fallbackDist = path.resolve(__dirname, 'dist');
    const staticRoot = fs.existsSync(path.join(distDir, 'index.html'))
      ? distDir
      : fs.existsSync(path.join(fallbackDist, 'index.html'))
        ? fallbackDist
        : path.resolve(__dirname);
    app.use(express.static(staticRoot));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(staticRoot, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`43Dmaker server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
