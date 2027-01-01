export interface StoryTextSceneLike {
  narration: string;
  captionChunks?: Array<{ text: string }>;
}

/**
 * Normalizes whitespace and typography before exact-text comparisons.
 * Words, casing and punctuation are intentionally NOT stripped, so missing,
 * shortened, reworded or added story text is detected.
 */
export function normalizeStoryText(text: string): string {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\s+/g, ' ')
    .trim();
}

function describeMismatch(expected: string, actual: string): string {
  let start = 0;
  const maxStart = Math.min(expected.length, actual.length);
  while (start < maxStart && expected[start] === actual[start]) start++;

  let endE = expected.length;
  let endA = actual.length;
  while (endE > start && endA > start && expected[endE - 1] === actual[endA - 1]) {
    endE--;
    endA--;
  }

  const missing = expected.slice(start, endE).trim();
  const extra = actual.slice(start, endA).trim();
  const parts: string[] = [];
  if (missing) parts.push(`Missing: "${missing.slice(0, 140)}"`);
  if (extra) parts.push(`Unexpected: "${extra.slice(0, 140)}"`);
  return parts.join(' · ') || 'The text does not match the pasted story exactly.';
}

/**
 * Verifies that the scenes reproduce the pasted story word-for-word, in order,
 * and that each scene's caption chunks reproduce that scene's narration exactly.
 */
export function validateStoryScenes(
  sourceText: string,
  scenes: StoryTextSceneLike[]
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const expected = normalizeStoryText(sourceText);
  if (!expected) errors.push('The pasted story is empty.');
  if (scenes.length === 0) errors.push('No scenes were created from the story.');

  if (expected && scenes.length > 0) {
    const actual = normalizeStoryText(scenes.map((scene) => String(scene.narration || '')).join(' '));
    if (actual !== expected) {
      errors.push(`Scenes do not match the pasted story exactly. ${describeMismatch(expected, actual)}`);
    }
  }

  scenes.forEach((scene, index) => {
    const chunks = (scene.captionChunks || []).filter(
      (chunk) => chunk && typeof chunk.text === 'string'
    );
    if (chunks.length === 0) return;
    const sceneText = normalizeStoryText(scene.narration || '');
    const chunkText = normalizeStoryText(chunks.map((chunk) => chunk.text).join(' '));
    if (chunkText !== sceneText) {
      errors.push(
        `Scene ${index + 1} caption lines do not match its narration exactly. ${describeMismatch(
          sceneText,
          chunkText
        )}`
      );
    }
  });

  return { ok: errors.length === 0, errors };
}
