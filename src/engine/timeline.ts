import {
  CaptionChunk,
  LineVisualCue,
  ObjectTransition,
  StoryProject,
  StoryScene,
  VoiceTiming,
} from '../types/story';
import { resolveLinePlace } from './place';

/**
 * Shared deterministic timing for preview, MP4 export, offline audio and SFX.
 *
 * Rules:
 * - With a voice timing map: captions, shots, emotes and actions follow speech
 *   timestamps; scenes change between sentences. Missing minimum shot time is
 *   added as silence padding (video grows, content is never squeezed).
 * - Without voice: every caption lasts at least 2 s (or 0.45 s per word when
 *   longer) and every shot lasts at least 3 s. The video grows as needed.
 * - Selling scenes get a silent/buyer pre-roll (~3 s per buyer) before their
 *   lines so the goods display empties sale by sale before the "sold out" line.
 */

export const MIN_SHOT_SEC = 3;
export const CROSSFADE_SEC = 0.5;
export const CROSSFADE_HALF_SEC = CROSSFADE_SEC / 2;
export const MIN_CAPTION_SEC = 2;
export const SEC_PER_WORD = 0.45;
export const SALE_SEC = 3;
export const SALES_PER_SCENE = 3;

// ---------------------------------------------------------------- helpers

export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function smooth01(v: number): number {
  const c = clamp01(v);
  return c * c * (3 - 2 * c);
}

/** Bump that eases 0 -> 1 over [a,b] and 1 -> 0 over [c,d]. */
export function bump(t: number, a: number, b: number, c: number, d: number): number {
  return smooth01((t - a) / Math.max(1e-4, b - a)) * (1 - smooth01((t - c) / Math.max(1e-4, d - c)));
}

export interface ResolvedChunk {
  text: string;
  visualCue?: LineVisualCue;
}

/** Splits a plain caption into short readable phrases (max 4 words, punctuation aware). */
export function splitCaptionIntoPhrases(text: string, maxWords = 4): string[] {
  const clean = text.trim();
  if (!clean) return [];
  const sentences = clean
    .split(/(?<=[.!?;:,])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const sentence of sentences) {
    const words = sentence.split(/\s+/).filter(Boolean);
    if (words.length <= maxWords) {
      out.push(sentence);
    } else {
      for (let i = 0; i < words.length; i += maxWords) {
        out.push(words.slice(i, i + maxWords).join(' '));
      }
    }
  }
  // Merge tiny trailing fragments ("po", "na") into the previous phrase.
  const merged: string[] = [];
  for (const phrase of out) {
    if (merged.length > 0 && countWords(phrase) <= 1 && countWords(merged[merged.length - 1]) < maxWords) {
      merged[merged.length - 1] = `${merged[merged.length - 1]} ${phrase}`;
    } else {
      merged.push(phrase);
    }
  }
  return merged.length > 0 ? merged : [clean];
}

/** Resolves the caption phrases for a scene (existing AI chunks or split caption). */
export function resolveSceneChunks(scene: StoryScene): ResolvedChunk[] {
  const raw: CaptionChunk[] =
    scene.captionChunks && scene.captionChunks.length > 0
      ? scene.captionChunks
      : [{ text: scene.caption || scene.narration || scene.title || '', startSec: 0, endSec: 3 }];

  const nonEmpty = raw.filter((c) => typeof c.text === 'string' && c.text.trim().length > 0);
  if (nonEmpty.length === 0) {
    return [{ text: scene.caption || scene.narration || scene.title || '' }];
  }

  // A single long caption (e.g. after editing) is split into readable phrases.
  if (nonEmpty.length === 1 && countWords(nonEmpty[0].text) > 5) {
    return splitCaptionIntoPhrases(nonEmpty[0].text).map((text) => ({
      text,
      visualCue: nonEmpty[0].visualCue,
    }));
  }

  return nonEmpty.map((c) => ({ text: c.text.trim(), visualCue: c.visualCue }));
}

export function getTimingSignature(project: StoryProject): string {
  return project.scenes
    .map((scene) => resolveSceneChunks(scene).map((c) => c.text).join('|'))
    .join('||');
}

// ---------------------------------------------------------------- market plan

const MARKET_RE = /market|palengke|tinda|tindahan|stall|bazaar|mercado|sari-?sari|flea|pamilihan/i;
const SELLING_RE =
  /\b(?:sold|sell|sells|selling|sales?|buyer|customers?|vendors?|vendor|profit|benta|bentahan|nabenta|nagbenta|ibenta|bebenta|paninda|tinda|tindero|tindera|bumili|bibili|nakabili|bili|binili|bayad|magbabayad|kumita|kitang|ubos|naubos|maubos|ubusin)\b|sold[\s-]?out|sell[\s-]?out/i;
const SOLD_OUT_RE =
  /sold[\s-]?out|sell[\s-]?out|naubos|na-?ubos|ubos\s+na|ubos\s+ang|ubusin|maubos|empty|wala\s+ng\s+nang|natirang\s+wala|all\s+gone|nothing\s+left/i;

function isGoodsTransition(tr?: ObjectTransition): boolean {
  if (!tr || tr.type === 'none') return false;
  if (tr.type !== 'fill_to_empty' && tr.type !== 'empty_to_fill' && tr.type !== 'disappear' && tr.type !== 'appear') {
    return false;
  }
  const target = (tr.target || '').toLowerCase();
  const goods =
    /basket|kaing|bayong|mango|mangga|fruit|prutas|paninda|goods|bread|tinapay|loaf|loaves|fish|isda|harvest|ani|sack|sako|crate|food|pagkain|display|stall|tray|pile|stock|item|product|produce|merch/i;
  const targetIsOther =
    /chest|box|baul|treasure|kayamanan|gold|coin|barya|campfire|fire|apoy|lantern|lamp|parol|flower|bulaklak|garden|well|balon|boat|bangka|canoe|ship/.test(
      target
    );
  if (goods.test(target)) return true;
  return (
    (tr.type === 'fill_to_empty' || tr.type === 'empty_to_fill') &&
    !targetIsOther &&
    /sell|sold|ubos|paninda|tinda|benta/i.test(`${tr.description || ''} ${target}`)
  );
}

export interface MarketPlan {
  /** Seconds of buyer sales staged before the scene's lines start. */
  preRollSec: number;
  saleCount: number;
  /** Index of the caption phrase that mentions the sell-out (or -1). */
  soldOutChunkIndex: number;
  /** Base colour/material family hint inferred from the scene's goods text. */
  goodsKind: 'mango' | 'generic';
  goodsColor: string;
}

function inferGoodsColor(text: string): string {
  const s = text.toLowerCase();
  if (/mango|mangga/.test(s)) return '#ffc21c';
  if (/banana|saging/.test(s)) return '#f4cf3a';
  if (/bread|tinapay|loaf|loaves|pan\b|bun/.test(s)) return '#d99242';
  if (/fish|isda|bangus|tilapia/.test(s)) return '#7cb2d1';
  if (/apple|mansanas|tomato|kamatis|berry|strawberry/.test(s)) return '#e04c3d';
  if (/flower|bulaklak|rose/.test(s)) return '#f56b89';
  if (/rice|palay|bigas|grain/.test(s)) return '#edd48c';
  if (/vegetable|gulay|leaf|dahon|herb/.test(s)) return '#66b849';
  return '#ffb52a';
}

/** Detects a selling scene for any story (market-like setting + selling evidence). */
export function getMarketPlan(scene: StoryScene): MarketPlan | null {
  const chunks = resolveSceneChunks(scene);
  const narrative = [scene.narration, scene.caption, ...chunks.map((c) => c.text)].join(' ').toLowerCase();
  const placeText = [
    scene.location || '',
    (scene.importantObjects || []).join(' '),
    scene.title || '',
  ]
    .join(' ')
    .toLowerCase();
  const marketLocation =
    scene.locationType === 'market_town' || MARKET_RE.test(placeText) || MARKET_RE.test(narrative);

  const transitions = chunks
    .map((c) => c.visualCue?.objectTransition)
    .filter((t): t is ObjectTransition => Boolean(t && t.type !== 'none'));
  const hasGoodsFill = transitions.some(
    (t) => (t.type === 'fill_to_empty' || t.type === 'empty_to_fill') && isGoodsTransition(t)
  );
  const strongSelling = SELLING_RE.test(narrative);
  if (!marketLocation || (!hasGoodsFill && !strongSelling)) return null;

  let soldOutChunkIndex = -1;
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    const tr = c.visualCue?.objectTransition;
    if ((tr && tr.type === 'fill_to_empty' && isGoodsTransition(tr)) || SOLD_OUT_RE.test(c.text)) {
      soldOutChunkIndex = i;
      break;
    }
  }
  if (soldOutChunkIndex < 0 && SOLD_OUT_RE.test(narrative)) soldOutChunkIndex = 0;

  const goodsText = [
    narrative,
    (scene.importantObjects || []).join(' '),
    transitions.map((t) => t.target || '').join(' '),
  ].join(' ');
  const goodsKind: 'mango' | 'generic' = /mango|mangga/.test(goodsText) ? 'mango' : 'generic';

  return {
    preRollSec: SALE_SEC * SALES_PER_SCENE,
    saleCount: SALES_PER_SCENE,
    soldOutChunkIndex,
    goodsKind,
    goodsColor: inferGoodsColor(goodsText),
  };
}

// ---------------------------------------------------------------- walk-home plan

export interface WalkHomePlan {
  /** Index of the first caption phrase that describes walking home. */
  firstChunkIndex: number;
  /** Index of the phrase during which the walker reaches the door. */
  arrivalChunkIndex: number;
}

/**
 * Finds the walk-home stretch of a scene from the same meaning-based line
 * resolver the renderer uses, so timing and visuals can never disagree.
 */
export function getWalkHomePlan(scene: StoryScene, marketStaged = false): WalkHomePlan | null {
  const chunks = resolveSceneChunks(scene);
  if (chunks.length === 0) return null;
  let first = -1;
  let last = -1;
  for (let i = 0; i < chunks.length; i++) {
    const place = resolveLinePlace(scene, chunks, i, marketStaged);
    if (place.environment === 'walk_home') {
      if (first < 0) first = i;
      last = i;
    }
  }
  if (first < 0) return null;
  return { firstChunkIndex: first, arrivalChunkIndex: last };
}

// ---------------------------------------------------------------- timeline

export interface TimelineChunk {
  text: string;
  visualCue?: LineVisualCue;
  /** Absolute timeline seconds. */
  startSec: number;
  endSec: number;
  localStartSec: number;
  localEndSec: number;
}

export interface VoiceSegmentPlan {
  timelineStartSec: number;
  timelineEndSec: number;
  voiceStartSec: number;
  voiceDurSec: number;
}

export interface TimelineScene {
  scene: StoryScene;
  index: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  chunks: TimelineChunk[];
  preRollSec: number;
  market: MarketPlan | null;
  /** Walk-home stretch of this scene (null when the scene does not walk home). */
  walkHome: WalkHomePlan | null;
  /** Absolute timeline time where this scene's speech starts (null without voice). */
  speechStartSec: number | null;
  speechEndSec: number | null;
}

export interface Timeline {
  scenes: TimelineScene[];
  durationSec: number;
  hasVoiceTiming: boolean;
  voiceSegments: VoiceSegmentPlan[];
}

const timelineCache = new WeakMap<StoryProject, Timeline>();

export function getTimeline(project: StoryProject): Timeline {
  const cached = timelineCache.get(project);
  if (cached) return cached;

  const scenes = project.scenes ?? [];
  const timing = project.voiceTiming;
  const chunksPerScene = scenes.map((s) => resolveSceneChunks(s));
  const timingValid =
    Boolean(timing) &&
    Array.isArray(timing!.scenes) &&
    timing!.scenes.length === scenes.length &&
    timing!.signature === getTimingSignature(project) &&
    timing!.scenes.every(
      (s, i) =>
        Number.isFinite(s.spokenStartSec) &&
        Number.isFinite(s.spokenEndSec) &&
        s.spokenEndSec > s.spokenStartSec &&
        Array.isArray(s.chunks) &&
        s.chunks.length === chunksPerScene[i].length
    );

  const result = timingValid
    ? buildVoiceTimeline(project, timing!, chunksPerScene)
    : buildNaturalTimeline(project, chunksPerScene);

  timelineCache.set(project, result);
  return result;
}

function buildNaturalTimeline(project: StoryProject, chunksPerScene: ResolvedChunk[][]): Timeline {
  const out: TimelineScene[] = [];
  let cursor = 0;
  project.scenes.forEach((scene, index) => {
    const market = getMarketPlan(scene);
    const walkHome = getWalkHomePlan(scene, Boolean(market));
    const preRollSec = market ? market.preRollSec : 0;
    const startSec = cursor;
    let local = preRollSec;
    const localChunks: Array<{ chunk: ResolvedChunk; localStart: number; localEnd: number }> = [];
    for (const chunk of chunksPerScene[index]) {
      const words = countWords(chunk.text);
      const dur = Math.max(MIN_CAPTION_SEC, SEC_PER_WORD * Math.max(1, words));
      localChunks.push({ chunk, localStart: local, localEnd: local + dur });
      local += dur;
    }
    let durationSec = Math.max(MIN_SHOT_SEC, local);
    // If the shot minimum adds time after the last phrase, hold that phrase.
    if (localChunks.length > 0 && durationSec > local) {
      localChunks[localChunks.length - 1].localEnd = durationSec;
    }
    if (localChunks.length === 0) {
      localChunks.push({
        chunk: { text: scene.caption || '' },
        localStart: preRollSec,
        localEnd: durationSec,
      });
    }
    const chunks: TimelineChunk[] = localChunks.map((c) => ({
      text: c.chunk.text,
      visualCue: c.chunk.visualCue,
      startSec: startSec + c.localStart,
      endSec: startSec + c.localEnd,
      localStartSec: c.localStart,
      localEndSec: c.localEnd,
    }));
    out.push({
      scene,
      index,
      startSec,
      endSec: startSec + durationSec,
      durationSec,
      chunks,
      preRollSec,
      market,
      walkHome,
      speechStartSec: null,
      speechEndSec: null,
    });
    cursor += durationSec;
  });

  return {
    scenes: out,
    durationSec: cursor,
    hasVoiceTiming: false,
    voiceSegments: [],
  };
}

function buildVoiceTimeline(
  project: StoryProject,
  timing: VoiceTiming,
  chunksPerScene: ResolvedChunk[][]
): Timeline {
  const n = project.scenes.length;
  const t0 = timing.scenes[0].spokenStartSec;
  const norm = (v: number) => Math.max(0, v - t0);
  const markets = project.scenes.map((s) => getMarketPlan(s));
  const walkHomes = project.scenes.map((s, i) => getWalkHomePlan(s, Boolean(markets[i])));
  const preRolls = markets.map((m) => (m ? m.preRollSec : 0));
  const spoken = timing.scenes.map((s) => ({
    start: norm(s.spokenStartSec),
    end: norm(s.spokenEndSec),
    chunks: s.chunks.map((c) => ({ start: norm(c.startSec), end: norm(c.endSec) })),
  }));

  // Sentence boundary between scene i and i+1 (midpoint of the spoken pause).
  const boundaries: number[] = [0];
  for (let i = 0; i < n - 1; i++) {
    const prevEnd = spoken[i].end;
    const nextStart = spoken[i + 1].start;
    const mid = nextStart >= prevEnd ? (prevEnd + nextStart) / 2 : nextStart;
    boundaries.push(Math.max(0, mid));
  }

  const TAIL_SEC = 0.9;
  let offset = preRolls[0] ?? 0;
  const out: TimelineScene[] = [];
  const voiceSegments: VoiceSegmentPlan[] = [];
  let T = 0;

  for (let i = 0; i < n; i++) {
    const scene = project.scenes[i];
    const market = markets[i];
    const preRollSec = preRolls[i] ?? 0;
    const startSec = T;
    const b = boundaries[i];
    const sp = spoken[i];

    let nextT: number;
    let nextOffset: number;
    if (i < n - 1) {
      const naturalDur = Math.max(0.05, boundaries[i + 1] - b) + preRollSec;
      const pad = Math.max(0, MIN_SHOT_SEC - naturalDur);
      nextT = startSec + naturalDur + pad;
      nextOffset = offset + pad + (preRolls[i + 1] ?? 0);
    } else {
      const speechEndTl = sp.end + offset;
      const minEnd = startSec + MIN_SHOT_SEC;
      nextT = Math.max(speechEndTl + TAIL_SEC, minEnd);
      nextOffset = offset;
    }
    const endSec = nextT;

    // Chunk display times follow speech timestamps; each phrase holds until the next one.
    const chunkTimings = chunksPerScene[i].map((chunk, j) => {
      const ct = sp.chunks[j] ?? { start: sp.start, end: sp.end };
      const startTl = Math.max(startSec, Math.min(endSec, ct.start + offset));
      return { chunk, startTl };
    });
    const chunks: TimelineChunk[] = chunkTimings.map((entry, j) => {
      const endTl = j < chunkTimings.length - 1 ? chunkTimings[j + 1].startTl : endSec;
      const localStart = entry.startTl - startSec;
      return {
        text: entry.chunk.text,
        visualCue: entry.chunk.visualCue,
        startSec: entry.startTl,
        endSec: Math.max(entry.startTl + 0.05, endTl),
        localStartSec: localStart,
        localEndSec: Math.max(localStart + 0.05, endTl - startSec),
      };
    });

    const speechStartTl = sp.start + offset;
    const speechEndTl = sp.end + offset;
    out.push({
      scene,
      index: i,
      startSec,
      endSec,
      durationSec: endSec - startSec,
      chunks,
      preRollSec,
      market,
      walkHome: walkHomes[i] ?? null,
      speechStartSec: speechStartTl,
      speechEndSec: speechEndTl,
    });

    const voiceStart = t0 + sp.start;
    const voiceDur = Math.max(0.05, sp.end - sp.start);
    if (voiceDur > 0.02) {
      voiceSegments.push({
        timelineStartSec: speechStartTl,
        timelineEndSec: speechEndTl,
        voiceStartSec: Math.max(0, voiceStart),
        voiceDurSec: voiceDur,
      });
    }

    offset = nextOffset;
    T = nextT;
  }

  return {
    scenes: out,
    durationSec: T,
    hasVoiceTiming: true,
    voiceSegments,
  };
}

// ---------------------------------------------------------------- voice alignment

const VOICE_FRAME_SEC = 0.02;

/** Proportional fallback timing (weighted by word count over the voice duration). */
export function buildProportionalVoiceTiming(
  project: StoryProject,
  voiceDurationSec: number,
  source: 'auto' | 'sync' = 'auto'
): VoiceTiming {
  const dur = Math.max(0.5, voiceDurationSec || 1);
  const chunksPerScene = project.scenes.map((s) => resolveSceneChunks(s));
  const weights = chunksPerScene.map((chunks) => chunks.map((c) => Math.max(1, countWords(c.text))));
  const total = weights.flat().reduce((a, b) => a + b, 0) || 1;
  let cursor = 0;
  const scenes = chunksPerScene.map((chunks, i) => {
    const sceneStart = cursor;
    const sceneChunks = chunks.map((_, j) => {
      const share = (weights[i][j] / total) * dur;
      const startSec = cursor;
      const endSec = cursor + share;
      cursor = endSec;
      return { startSec, endSec };
    });
    const last = sceneChunks[sceneChunks.length - 1];
    return {
      spokenStartSec: sceneStart,
      spokenEndSec: last ? last.endSec : sceneStart,
      chunks: sceneChunks,
    };
  });
  return {
    voiceDurationSec: dur,
    signature: getTimingSignature(project),
    scenes,
    source,
  };
}

interface SpeechInterval {
  start: number;
  end: number;
}

/** Detects voiced speech intervals from decoded mono audio (RMS envelope + pause merging). */
export function detectSpeechIntervals(samples: Float32Array, sampleRate: number): SpeechInterval[] {
  if (samples.length === 0 || sampleRate <= 0) return [];
  const frame = Math.max(1, Math.round(sampleRate * VOICE_FRAME_SEC));
  const frameCount = Math.ceil(samples.length / frame);
  const rms = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    const start = f * frame;
    const end = Math.min(samples.length, start + frame);
    let sum = 0;
    for (let i = start; i < end; i++) {
      const v = samples[i];
      sum += v * v;
    }
    rms[f] = Math.sqrt(sum / Math.max(1, end - start));
  }

  // Adaptive threshold from the loudness distribution (robust to quiet recordings).
  const sorted = Array.from(rms).sort((a, b) => a - b);
  const p10 = sorted[Math.floor(sorted.length * 0.1)] ?? 0;
  const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
  if (p95 < 0.002) return [];
  const threshold = Math.max(0.006, p10 + (p95 - p10) * 0.1);

  const voiced: boolean[] = new Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    // Light smoothing across neighbours avoids single-frame dropouts.
    const a = rms[Math.max(0, f - 1)];
    const b = rms[f];
    const c = rms[Math.min(frameCount - 1, f + 1)];
    voiced[f] = a + b + c >= threshold * 3 * 0.85;
  }

  const intervals: SpeechInterval[] = [];
  let startF = -1;
  for (let f = 0; f <= frameCount; f++) {
    const on = f < frameCount && voiced[f];
    if (on && startF < 0) startF = f;
    if (!on && startF >= 0) {
      intervals.push({
        start: (startF * frame) / sampleRate,
        end: (Math.min(samples.length, f * frame) / sampleRate),
      });
      startF = -1;
    }
  }

  // Merge pauses shorter than 0.24 s (consonant gaps / breaths inside a sentence).
  const mergeGap = 0.24;
  const merged: SpeechInterval[] = [];
  for (const iv of intervals) {
    const last = merged[merged.length - 1];
    if (last && iv.start - last.end < mergeGap) {
      last.end = iv.end;
    } else {
      merged.push({ ...iv });
    }
  }

  // Drop clicks and tiny fragments.
  return merged.filter((iv) => iv.end - iv.start >= 0.12);
}

/** Splits the longest intervals until there are at least `need` of them (pauses get subdivided). */
function subdivideIntervals(intervals: SpeechInterval[], need: number): SpeechInterval[] {
  const out = intervals.map((iv) => ({ ...iv }));
  let guard = 0;
  while (out.length < need && out.length > 0 && guard++ < 200) {
    let best = 0;
    for (let i = 1; i < out.length; i++) {
      if (out[i].end - out[i].start > out[best].end - out[best].start) best = i;
    }
    const iv = out[best];
    const mid = (iv.start + iv.end) / 2;
    out.splice(best, 1, { start: iv.start, end: mid }, { start: mid, end: iv.end });
  }
  return out;
}

/**
 * Maps every story scene onto its own group of detected speech interval(s)
 * (scenes never share a phrase, so scene changes land on the pauses between
 * sentences) and spreads the scene's caption chunks across its own speech time.
 */
export function buildVoiceTimingFromIntervals(
  project: StoryProject,
  voiceDurationSec: number,
  intervals: SpeechInterval[],
  source: 'auto' | 'sync' = 'auto'
): VoiceTiming {
  const chunksPerScene = project.scenes.map((s) => resolveSceneChunks(s));
  const sceneCount = chunksPerScene.length;
  const weights = chunksPerScene.map((chunks) => chunks.map((c) => Math.max(0.6, countWords(c.text))));
  const sceneWeights = weights.map((w) => w.reduce((a, b) => a + b, 0) || 1);

  const usable = intervals
    .map((iv) => ({
      start: Math.max(0, Math.min(voiceDurationSec, iv.start)),
      end: Math.max(0, Math.min(voiceDurationSec, iv.end)),
    }))
    .filter((iv) => iv.end - iv.start > 0.05)
    .sort((a, b) => a.start - b.start);
  if (usable.length === 0 || sceneCount === 0) {
    return buildProportionalVoiceTiming(project, voiceDurationSec, source);
  }

  const totalSpeech = usable.reduce((acc, iv) => acc + (iv.end - iv.start), 0);
  if (totalSpeech < 0.4) return buildProportionalVoiceTiming(project, voiceDurationSec, source);

  // One group of contiguous speech intervals per scene.
  const ivs = usable.length >= sceneCount ? usable : subdivideIntervals(usable, sceneCount);
  const K = ivs.length;
  const totalSceneWeight = sceneWeights.reduce((a, b) => a + b, 0) || 1;
  const prefix = [0];
  for (const iv of ivs) prefix.push(prefix[prefix.length - 1] + (iv.end - iv.start));

  // DP: partition speech intervals into sceneCount non-empty consecutive groups so each
  // scene's speech duration stays close to its share of the text.
  const dp: number[][] = Array.from({ length: sceneCount + 1 }, () => new Array(K + 1).fill(Infinity));
  const choice: number[][] = Array.from({ length: sceneCount + 1 }, () => new Array(K + 1).fill(-1));
  dp[0][0] = 0;
  for (let s = 1; s <= sceneCount; s++) {
    const expected = (totalSpeech * sceneWeights[s - 1]) / totalSceneWeight;
    for (let k = s; k <= K - (sceneCount - s); k++) {
      for (let j = s - 1; j < k; j++) {
        if (!Number.isFinite(dp[s - 1][j])) continue;
        const dur = prefix[k] - prefix[j];
        const cost = dp[s - 1][j] + (dur - expected) * (dur - expected);
        if (cost < dp[s][k]) {
          dp[s][k] = cost;
          choice[s][k] = j;
        }
      }
    }
  }
  const groups: Array<[number, number]> = new Array(sceneCount);
  let kCursor = K;
  for (let s = sceneCount; s >= 1; s--) {
    const j = choice[s][kCursor] >= 0 ? choice[s][kCursor] : s - 1;
    groups[s - 1] = [j, kCursor];
    kCursor = j;
  }

  const scenes: VoiceTiming["scenes"] = chunksPerScene.map((chunks, si) => {
    const [a, b] = groups[si];
    const group = ivs.slice(a, Math.max(a + 1, b));
    const groupSpeech = group.reduce((acc, iv) => acc + (iv.end - iv.start), 0) || 0.1;
    const groupWeight = sceneWeights[si];
    const segW = group.map((iv) => ((iv.end - iv.start) / groupSpeech) * groupWeight);

    // Cumulative weight -> voice time inside this scene's speech intervals.
    const timeAt = (w: number, side: "start" | "end"): number => {
      const target = Math.max(0, Math.min(groupWeight, w));
      let accW = 0;
      for (let i = 0; i < group.length; i++) {
        const sw = segW[i];
        const len = group[i].end - group[i].start;
        const nextW = accW + sw;
        if (side === "end" ? target <= nextW + 1e-9 : target < nextW - 1e-9) {
          const frac = sw > 1e-9 ? (target - accW) / sw : 1;
          return group[i].start + Math.max(0, Math.min(1, frac)) * len;
        }
        if (side === "start" && Math.abs(target - nextW) <= 1e-9) {
          // Exactly on a pause: the next phrase begins when speech resumes.
          return i < group.length - 1 ? group[i + 1].start : group[i].end;
        }
        accW = nextW;
      }
      return group[group.length - 1].end;
    };

    let wCursor = 0;
    const sceneChunks = chunks.map((_, j) => {
      const w = weights[si][j];
      const startSec = timeAt(wCursor, "start");
      const endSec = timeAt(wCursor + w, "end");
      wCursor += w;
      return { startSec, endSec: Math.max(startSec + 0.08, endSec) };
    });
    const first = sceneChunks[0] ?? { startSec: group[0].start, endSec: group[0].end };
    const last = sceneChunks[sceneChunks.length - 1] ?? first;
    return {
      spokenStartSec: group[0].start,
      spokenEndSec: group[group.length - 1].end,
      chunks: sceneChunks,
    };
  });

  return {
    voiceDurationSec,
    signature: getTimingSignature(project),
    scenes,
    source,
  };
}

function decodeAudioFromUrl(url: string): Promise<{ buffer: AudioBuffer; sampleRate: number }> {
  return new Promise((resolve, reject) => {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      reject(new Error('Web Audio is not supported in this browser.'));
      return;
    }
    const ctx = new AudioCtx();
    fetch(url)
      .then((res) => res.arrayBuffer())
      .then((arr) => ctx.decodeAudioData(arr))
      .then((buffer) => {
        ctx.close().catch(() => {});
        resolve({ buffer, sampleRate: buffer.sampleRate });
      })
      .catch((err) => {
        ctx.close().catch(() => {});
        reject(err);
      });
  });
}

/**
 * Client-side voice alignment: analyses the actual voice audio (RMS + pauses)
 * and maps the story's caption phrases onto the spoken intervals. Works without
 * any server/API key; falls back to word-weighted proportional timing.
 */
export async function alignProjectToVoice(
  project: StoryProject,
  voiceUrl: string,
  voiceDurationSec: number,
  source: 'auto' | 'sync' = 'auto'
): Promise<VoiceTiming> {
  try {
    const { buffer, sampleRate } = await decodeAudioFromUrl(voiceUrl);
    const duration = Number.isFinite(buffer.duration) && buffer.duration > 0 ? buffer.duration : voiceDurationSec;
    const ch0 = buffer.getChannelData(0);
    let samples = ch0;
    if (buffer.numberOfChannels > 1) {
      const ch1 = buffer.getChannelData(1);
      const mono = new Float32Array(ch0.length);
      for (let i = 0; i < ch0.length; i++) mono[i] = (ch0[i] + ch1[i]) * 0.5;
      samples = mono;
    }
    const intervals = detectSpeechIntervals(samples, sampleRate);
    return buildVoiceTimingFromIntervals(project, duration, intervals, source);
  } catch {
    return buildProportionalVoiceTiming(project, voiceDurationSec, source);
  }
}

/**
 * Re-times an existing alignment after text edits using the previous timing's
 * speech intervals (no audio decode needed). Returns null if incompatible.
 */
export function cloneVoiceTiming(timing: VoiceTiming): VoiceTiming {
  return {
    voiceDurationSec: timing.voiceDurationSec,
    signature: timing.signature,
    source: timing.source,
    scenes: timing.scenes.map((s) => ({
      spokenStartSec: s.spokenStartSec,
      spokenEndSec: s.spokenEndSec,
      chunks: s.chunks.map((c) => ({ startSec: c.startSec, endSec: c.endSec })),
    })),
  };
}
