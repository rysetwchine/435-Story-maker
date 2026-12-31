import { LineVisualCue, LocationType, SceneEnvironment, StoryScene } from '../types/story';

/**
 * Meaning-based place detection for individual script lines.
 *
 * The visual scene should follow what a line is actually about (a market,
 * a farm field, home, the river, ...) instead of reusing one background for
 * every location in a story. Detection is a pure text function so preview
 * and export always agree.
 */

export type PlaceKind =
  | 'market'
  | 'farm_field'
  | 'home'
  | 'yard'
  | 'river'
  | 'beach'
  | 'forest'
  | 'mountain'
  | 'meadow'
  | 'city';

export interface PlaceResolution {
  kind: PlaceKind | 'default';
  /** Explicit location type implied by the place, or null to keep the scene's own setting. */
  locationType: LocationType | null;
  environment: SceneEnvironment;
  /** True when the text explicitly named a place (not just a scene-level fallback). */
  explicit: boolean;
}

type Rule = {
  kind: PlaceKind;
  re: RegExp;
  priority: number;
};

const WORD = (body: string) => new RegExp(`\\b(?:${body})\\b`, 'gi');

const LINE_RULES: Rule[] = [
  {
    kind: 'market',
    priority: 9,
    re: WORD(
      'palengke|palenke|pamilihan|talipapa|tiangge|mercado|market|markets|marketplace|bazaar|bazaar|tindahan|tindang|nagtitinda|nagtitindahan|magtitinda|tumitinda|paninda|tinda|puwesto|stall|stalls|sari-?sari'
    ),
  },
  {
    kind: 'farm_field',
    priority: 8,
    re: WORD(
      'bukid|bukiran|kabukiran|bungkal|magbungkal|bumubungkal|bubungkalin|bungkalin|nagbubungkal|magbubungkal|lupa|lupang|taniman|pagtatanim|nagtatanim|magtatanim|itanim|tinanim|araro|araruhin|paddy|palayan|palay|farmland|farm\\s+field|tilled|tilling|soil|dig|digs|digging|dug|hoeing|hoe|plowing|plowed|plow|planting|crops?|fields?'
    ),
  },
  {
    kind: 'home',
    priority: 7,
    re: WORD(
      'bahay|tahanan|kubo|kusina|sala|silid|kuwarto|cottage|house|home|hut|kitchen|living\\s+room|bedroom|indoors?'
    ),
  },
  {
    kind: 'yard',
    priority: 6,
    re: WORD('bakuran|bakod|yard|backyard|garden|hardin|lawanan'),
  },
  {
    kind: 'river',
    priority: 5,
    re: WORD('ilog|river|sapa|batis|creek|stream|lawa|lake|tabing\\s+ilog'),
  },
  {
    kind: 'beach',
    priority: 4,
    re: WORD('dagat|beach|seashore|shore|dalampasigan|baybayin|ocean|sea|coast'),
  },
  {
    kind: 'forest',
    priority: 3,
    re: WORD('gubat|kagubatan|forest|woods|woodland|jungle'),
  },
  {
    kind: 'mountain',
    priority: 2,
    re: WORD('bundok|kabundukan|mountain|mountains|hills?|burol|ridge|trail'),
  },
  {
    kind: 'meadow',
    priority: 2,
    re: WORD('parang|meadow|pasture|pastulan'),
  },
  {
    kind: 'city',
    priority: 1,
    re: WORD(
      'lungsod|siyudad|syudad|city|poblacion|kalsada|kalye|street|plaza|town\\s+proper|suburb|baytown'
    ),
  },
];

/** Strong work/soil words that mark a scene as a tilled farm field. */
const FIELD_WORK_RE = WORD(
  'bukid|bukiran|kabukiran|bungkal|magbungkal|bumubungkal|bubungkalin|bungkalin|nagbubungkal|magbubungkal|lupa|lupang|taniman|pagtatanim|nagtatanim|magtatanim|itanim|tinanim|araro|araruhin|farmland|farm\\s+field|tilled|tilling|soil|dig|digs|digging|dug|hoeing|plowing|plowed|plow|planting|crops?'
);

const EARLY_MORNING_RE =
  /maagang\s+gumigising|gumigising\s+nang\s+maaga|maagang\s+magising|madaling\s+araw|bukang[-\s]?liwayway|pagsikat\s+ng\s+araw|sunrise|\bdawn\b|early\s+morning|break\s+of\s+day|\bmorning\b|\bumaga\b|\bmaagang\b/i;

const WALK_HOME_RE =
  /\b(?:umuwi|umuuwi|umuwing|uwi|pauwi|papauwi|pag[-\s]?uwi|naglalakad\s+pauwi|naglakad\s+pauwi|maglalakad\s+pauwi|maglakad\s+pauwi|naglalakad\s+pa(?:uwi|uwi)|walking\s+home|walks?\s+home|walked\s+home|walk\s+home|going\s+home|goes?\s+home|went\s+home|on\s+the\s+way\s+home|way\s+home|heading\s+home|head(?:s|ed)?\s+home|homeward)\b/i;

/** True when a line describes someone walking / heading home (any story, any language above). */
export function isWalkHomeText(text: string): boolean {
  return WALK_HOME_RE.test(text || '');
}

function makeWalkHomePlace(): PlaceResolution {
  return {
    kind: 'home',
    locationType: 'farm_village',
    environment: 'walk_home',
    explicit: true,
  };
}

const PLACE_META: Record<PlaceKind, { locationType: LocationType; environment: SceneEnvironment }> = {
  market: { locationType: 'market_town', environment: 'palengke' },
  farm_field: { locationType: 'farm_village', environment: 'farm_field' },
  home: { locationType: 'hut_home', environment: 'default' },
  yard: { locationType: 'farm_village', environment: 'default' },
  river: { locationType: 'riverbank', environment: 'default' },
  beach: { locationType: 'coastal_beach', environment: 'default' },
  forest: { locationType: 'forest', environment: 'default' },
  mountain: { locationType: 'mountain_trail', environment: 'default' },
  meadow: { locationType: 'meadow', environment: 'default' },
  city: { locationType: 'city_street', environment: 'default' },
};

const DEFAULT_PLACE: PlaceResolution = {
  kind: 'default',
  locationType: null,
  environment: 'default',
  explicit: false,
};

const textCache = new Map<string, PlaceResolution>();
const CACHE_LIMIT = 600;

function makePlace(kind: PlaceKind, explicit = true): PlaceResolution {
  const meta = PLACE_META[kind];
  return {
    kind,
    locationType: meta.locationType,
    environment: meta.environment,
    explicit,
  };
}

/**
 * Detects the place a text is about. When multiple place words appear, the
 * right-most mention wins (the destination of a sentence); ties use priority.
 */
export function detectPlaceInText(text: string, strongFieldOnly = false): PlaceResolution {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return DEFAULT_PLACE;
  const cacheKey = `${strongFieldOnly ? '1' : '0'}|${clean.toLowerCase()}`;
  const hit = textCache.get(cacheKey);
  if (hit) return hit;

  let bestKind: PlaceKind | null = null;
  let bestEnd = -1;
  let bestPriority = -1;
  const lower = clean.toLowerCase();

  if (strongFieldOnly) {
    const m = FIELD_WORK_RE.exec(lower);
    FIELD_WORK_RE.lastIndex = 0;
    if (m) {
      bestKind = 'farm_field';
      bestEnd = m.index + m[0].length;
      bestPriority = 8;
    }
  }

  for (const rule of LINE_RULES) {
    if (strongFieldOnly && rule.kind === 'farm_field') continue;
    rule.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rule.re.exec(lower)) !== null) {
      const end = m.index + m[0].length;
      if (end > bestEnd || (end === bestEnd && rule.priority > bestPriority)) {
        bestEnd = end;
        bestKind = rule.kind;
        bestPriority = rule.priority;
      }
      // Zero-length guards (none expected) to avoid an infinite loop.
      if (m[0].length === 0) rule.re.lastIndex += 1;
    }
    rule.re.lastIndex = 0;
  }

  const result = bestKind ? makePlace(bestKind) : DEFAULT_PLACE;
  if (textCache.size > CACHE_LIMIT) textCache.clear();
  textCache.set(cacheKey, result);
  return result;
}

function detectCuePlace(cue: LineVisualCue): PlaceResolution {
  const cueText = [cue.location || '', ...(cue.visibleActions || [])].join(' ');
  const fromText = detectPlaceInText(cueText, true);
  if (fromText.kind !== 'default') return fromText;

  switch (cue.locationType) {
    case 'market_town':
      return makePlace('market');
    case 'hut_home':
      return makePlace('home');
    case 'riverbank':
      return makePlace('river');
    case 'coastal_beach':
      return makePlace('beach');
    case 'forest':
      return makePlace('forest');
    case 'mountain_trail':
      return makePlace('mountain');
    case 'meadow':
      return makePlace('meadow');
    case 'city_street':
      return makePlace('city');
    default:
      return DEFAULT_PLACE;
  }
}

/**
 * Scene-level baseline place: the strongest semantic signal in the scene's
 * title, narration, location and actions (plus soil-work/digging pose).
 */
export function resolveScenePlace(scene: StoryScene, marketStaged = false): PlaceResolution {
  if (marketStaged) return makePlace('market');

  const locType = scene.locationType;
  const background = scene.background;

  // Market metadata always wins: selling scenes belong in the palengke.
  if (locType === 'market_town' || background === 'town_market') return makePlace('market');

  const sceneText = [
    scene.title || '',
    scene.narration || '',
    scene.location || '',
    ...(scene.visibleActions || []),
  ].join(' ');
  if (isWalkHomeText(sceneText)) return makeWalkHomePlace();
  const detected = detectPlaceInText(sceneText, true);
  if (detected.kind !== 'default') return detected;

  const isFarmSetting = !locType || locType === 'farm_village';
  if (isFarmSetting) {
    const digging =
      scene.pose === 'digging' ||
      (scene.prop === 'shovel' && /\bdig(?:ging)?\b/i.test(sceneText));
    if (digging) return makePlace('farm_field', false);
  }

  return DEFAULT_PLACE;
}

export interface PlaceChunkLike {
  text: string;
  visualCue?: LineVisualCue;
}

/**
 * Resolves the place for the active script line. Starts from the scene
 * baseline, then walks the scene's chunks up to the active one: each explicit
 * place in a line (or a location-changing cue) takes over, otherwise the
 * previous place carries forward. Pre-roll uses the scene baseline.
 */
export function resolveLinePlace(
  scene: StoryScene,
  chunks: PlaceChunkLike[],
  activeChunkIndex: number,
  marketStaged = false
): PlaceResolution {
  const base = resolveScenePlace(scene, marketStaged);
  if (!chunks || chunks.length === 0 || activeChunkIndex < 0) return base;

  let current = base;
  const last = Math.min(activeChunkIndex, chunks.length - 1);
  for (let i = 0; i <= last; i++) {
    const chunk = chunks[i];
    if (!chunk) continue;
    // A line about walking / heading home takes over even in a staged market scene.
    if (isWalkHomeText(chunk.text || '')) {
      current = makeWalkHomePlace();
      continue;
    }
    const fromText = detectPlaceInText(chunk.text || '', false);
    if (fromText.kind !== 'default') {
      current = fromText;
      continue;
    }
    const cue = chunk.visualCue;
    if (cue && cue.mentionsLocation !== false) {
      const fromCue = detectCuePlace(cue);
      if (fromCue.kind === 'default') continue;
      // While walking home, a generic "home" cue keeps the walk going; an
      // explicit different place (river, market, ...) ends it.
      if (current.environment === 'walk_home' && fromCue.kind === 'home') continue;
      current = fromCue;
    }
  }
  return current;
}

/** True when a farm-field scene's script means early morning / sunrise. */
export function isEarlyMorningField(scene: StoryScene, activeCaption: string): boolean {
  const text = `${scene.title || ''} ${scene.narration || ''} ${scene.caption || ''} ${activeCaption || ''}`;
  return EARLY_MORNING_RE.test(text);
}
