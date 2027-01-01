import {
  StoryDraft,
  StoryMeta,
  StoryPart,
  StoryProject,
  StoryScene,
} from '../types/story';

/**
 * Long stories are split into ~1 minute parts at scene boundaries only.
 * A cut is only allowed after a scene whose narration ends at a sentence
 * boundary, so a part never ends in the middle of a sentence.
 */
export const PART_TARGET_SEC = 60;
/** Stories up to this estimated length stay a single part (same as before). */
export const SINGLE_PART_MAX_SEC = 90;
/** Do not create a multi-part split whose average part is shorter than this. */
export const PART_MIN_AVERAGE_SEC = 45;

const SENTENCE_END_RE = /[.!?…]["'”’)\]]*$/;

export function endsAtSentenceBoundary(text: string): boolean {
  return SENTENCE_END_RE.test(String(text || '').trim());
}

export function buildPartText(scenes: StoryScene[]): string {
  return scenes
    .map((scene) => String(scene.narration || '').trim())
    .filter(Boolean)
    .join(' ');
}

export function estimateSceneDuration(scene: StoryScene): number {
  const words = String(scene.narration || scene.caption || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  const reported = Number(scene.durationSec);
  return Math.max(
    2.2,
    Number.isFinite(reported) && reported > 0 ? reported : 0,
    words * 0.42
  );
}

function safeCutBoundaries(scenes: StoryScene[]): boolean[] {
  // safe[i] === true means a part may start at scene i (cut BEFORE scene i),
  // which is only allowed when the previous scene ends at a sentence boundary.
  return scenes.map((_, index) =>
    index === 0 ? true : endsAtSentenceBoundary(scenes[index - 1].narration)
  );
}

function splitWithMinimumParts(
  scenes: StoryScene[],
  durations: number[],
  n: number
): StoryScene[][] | null {
  const m = scenes.length;
  if (n < 1 || n > m) return null;
  const safe = safeCutBoundaries(scenes);
  const prefix = [0];
  for (let i = 0; i < m; i++) prefix.push(prefix[i] + durations[i]);

  // DP[g][end] = minimum cost to split scenes[0..end) into g parts.
  // Cost = sum of (partDuration - target)^2, keeping every part near ~1 minute.
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(Infinity));
  const prevCut: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(-1));
  dp[0][0] = 0;

  for (let g = 1; g <= n; g++) {
    for (let end = g; end <= m; end++) {
      // Only final end of the whole story or a sentence-boundary cut may close a group.
      if (end < m && !safe[end]) continue;
      for (let start = g - 1; start < end; start++) {
        if (!Number.isFinite(dp[g - 1][start])) continue;
        if (!safe[start]) continue;
        // Leave at least one scene for each remaining part.
        if (m - end < n - g) continue;
        const partDur = prefix[end] - prefix[start];
        const cost = dp[g - 1][start] + (partDur - PART_TARGET_SEC) ** 2;
        if (cost < dp[g][end]) {
          dp[g][end] = cost;
          prevCut[g][end] = start;
        }
      }
    }
  }

  if (!Number.isFinite(dp[n][m])) return null;

  const groups: StoryScene[][] = [];
  let end = m;
  for (let g = n; g >= 1; g--) {
    const start = prevCut[g][end];
    if (start < 0) return null;
    groups.unshift(scenes.slice(start, end));
    end = start;
  }
  return groups.length === n ? groups : null;
}

/** Splits a full scene list into contiguous ~1 minute groups (never mid-scene/sentence). */
export function splitScenesIntoParts(scenes: StoryScene[]): StoryScene[][] {
  if (scenes.length <= 1) return scenes.length === 1 ? [scenes] : [];

  const durations = scenes.map(estimateSceneDuration);
  const total = durations.reduce((a, b) => a + b, 0);
  if (total <= SINGLE_PART_MAX_SEC) return [scenes];

  let desiredPartCount = Math.max(2, Math.round(total / PART_TARGET_SEC));
  while (desiredPartCount > 2 && total / desiredPartCount < PART_MIN_AVERAGE_SEC) {
    desiredPartCount--;
  }
  desiredPartCount = Math.min(desiredPartCount, scenes.length);
  if (desiredPartCount <= 1) return [scenes];

  // If sentence-safe boundaries cannot support the requested part count, try
  // fewer parts; never fall back to a mid-sentence cut.
  for (let n = desiredPartCount; n >= 2; n--) {
    const groups = splitWithMinimumParts(scenes, durations, n);
    if (groups) return groups;
  }
  return [scenes];
}

/** Builds the draft parts (shared metadata + per-part scenes/text/labels) shown before applying. */
export function buildStoryDraftFromProject(project: StoryProject): StoryDraft {
  const groups = splitScenesIntoParts(project.scenes);
  const isMultiPart = groups.length > 1;
  const typedBadge = (project.partLabel || 'PART 1').trim().toUpperCase().slice(0, 18) || 'PART 1';

  const parts = groups.map((scenes, index) => ({
    partLabel: isMultiPart ? `PART ${index + 1}` : typedBadge,
    text: buildPartText(scenes),
    scenes,
    estimatedSec: scenes.reduce((sum, scene) => sum + estimateSceneDuration(scene), 0),
  }));

  return {
    meta: {
      title: project.title,
      language: project.language,
      settingAnalysis: project.settingAnalysis,
      character: project.character,
    },
    sourceText: project.fullText,
    parts,
  };
}

/** Rebuilds the single-part StoryProject shape understood by the renderer, timeline and exporter. */
export function buildStoryProject(
  meta: StoryMeta,
  part: StoryPart,
  partIndex: number,
  partCount: number
): StoryProject {
  return {
    title: meta.title,
    partLabel: part.partLabel,
    language: meta.language,
    fullText: part.text,
    settingAnalysis: meta.settingAnalysis,
    character: meta.character,
    scenes: part.scenes,
    voiceTiming: part.voiceTiming ?? null,
    partIndex,
    partCount,
  };
}
