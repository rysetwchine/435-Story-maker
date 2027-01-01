import {
  BackgroundId,
  CaptionChunk,
  CharacterStyle,
  LocationType,
  ObjectTransition,
  StoryProject,
  StoryScene,
  TimeOfDay,
  WeatherCondition,
} from '../types/story';
import { MarketStageState, ThreeStoryWorld, WalkHomeState, WorldAnimState } from './threeWorld';
import { WALK_CYCLE_FREQ } from './character3d';
import {
  isEarlyMorningField,
  resolveLinePlace,
} from './place';
import {
  CROSSFADE_HALF_SEC,
  CROSSFADE_SEC,
  SALE_SEC,
  Timeline,
  TimelineScene,
  bump,
  clamp01,
  getTimeline,
  smooth01,
} from './timeline';

export const CANVAS_WIDTH = 720;
export const CANVAS_HEIGHT = 1280;
export const EXPORT_SCALE = 1.5;
export const EXPORT_WIDTH = Math.round(CANVAS_WIDTH * EXPORT_SCALE); // 1080
export const EXPORT_HEIGHT = Math.round(CANVAS_HEIGHT * EXPORT_SCALE); // 1920

export interface ActiveSceneInfo {
  scene: StoryScene;
  sceneIndex: number;
  localTime: number;
  sceneProgress: number;
  activeCaption: string;
  activeChunk: CaptionChunk | null;
  activeChunkIndex: number;
  chunkProgress: number;
  captionPopProgress: number;
  prevScene: StoryScene | null;
}

let worldInstance: ThreeStoryWorld | null = null;
let worldRenderScale = 1;
let shotCanvasA: HTMLCanvasElement | null = null;
let shotCanvasB: HTMLCanvasElement | null = null;

function getThreeWorld(): ThreeStoryWorld {
  if (!worldInstance) {
    worldInstance = new ThreeStoryWorld();
    if (worldRenderScale !== 1) worldInstance.setRenderScale(worldRenderScale);
  }
  return worldInstance;
}

/** Resize the shared Three.js renderer (1 = 720×1280 preview, 1.5 = 1080×1920 export). */
export function setWorldRenderScale(scale: number): void {
  worldRenderScale = scale;
  worldInstance?.setRenderScale(scale);
}

export function disposeThreeWorld(): void {
  if (worldInstance) {
    worldInstance.dispose();
    worldInstance = null;
  }
  worldRenderScale = 1;
  shotCanvasA = null;
  shotCanvasB = null;
}

/** Total timeline duration (timeline.ts is the single source of truth). */
export function getTotalDuration(project: StoryProject): number {
  return getTimeline(project).durationSec;
}

/** Absolute timeline second where a scene starts (used for scene-jump buttons). */
export function getSceneStartTime(project: StoryProject, sceneIndex: number): number {
  const tl = getTimeline(project);
  if (tl.scenes.length === 0) return 0;
  const idx = Math.max(0, Math.min(tl.scenes.length - 1, sceneIndex));
  return tl.scenes[idx].startSec;
}

/** Finds the primary timeline scene at an absolute time (boundary belongs to the incoming shot). */
function findSceneIndexAt(tl: Timeline, timeSec: number): number {
  const n = tl.scenes.length;
  for (let i = 0; i < n; i++) {
    const ts = tl.scenes[i];
    if (timeSec < ts.endSec || i === n - 1) return i;
  }
  return n - 1;
}

/** Resolves captions/cues for one scene at an absolute timeline time. */
function resolveSceneAt(tl: Timeline, sceneIndex: number, timeSec: number): ActiveSceneInfo {
  const n = tl.scenes.length;
  const idx = Math.max(0, Math.min(n - 1, sceneIndex));
  const ts = tl.scenes[idx];
  const scene = ts.scene;
  const localTime = Math.max(0, Math.min(ts.durationSec, timeSec - ts.startSec));
  const sceneProgress = ts.durationSec > 0 ? localTime / ts.durationSec : 1;

  let activeCaption = '';
  let activeChunk: CaptionChunk | null = null;
  let activeChunkIndex = -1;
  let chunkProgress = sceneProgress;
  let captionPopProgress = 1;

  const chunks = ts.chunks;
  if (chunks.length > 0) {
    let chosenIdx = -1;
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      if (localTime >= c.localStartSec && localTime < c.localEndSec) {
        chosenIdx = i;
        break;
      }
    }
    if (chosenIdx < 0) {
      const first = chunks[0];
      const last = chunks[chunks.length - 1];
      if (localTime >= last.localEndSec) {
        chosenIdx = chunks.length - 1;
      } else if (localTime < first.localStartSec) {
        // Pre-roll / lead-in silence before the first phrase: no caption yet.
        chosenIdx = -1;
      } else {
        // Small gap between phrases: hold the previous phrase.
        let prev = 0;
        for (let i = 0; i < chunks.length; i++) {
          if (localTime >= chunks[i].localStartSec) prev = i;
        }
        chosenIdx = prev;
      }
    }
    if (chosenIdx >= 0) {
      const tc = chunks[chosenIdx];
      activeCaption = tc.text;
      activeChunk = {
        text: tc.text,
        startSec: tc.localStartSec,
        endSec: tc.localEndSec,
        visualCue: tc.visualCue,
      };
      activeChunkIndex = chosenIdx;
      const cDur = Math.max(0.1, tc.localEndSec - tc.localStartSec);
      chunkProgress = clamp01((localTime - tc.localStartSec) / cDur);
      captionPopProgress = Math.min(1, Math.max(0, localTime - tc.localStartSec) / 0.16);
    }
  }

  return {
    scene,
    sceneIndex: idx,
    localTime,
    sceneProgress,
    activeCaption,
    activeChunk,
    activeChunkIndex,
    chunkProgress,
    captionPopProgress,
    prevScene: idx > 0 ? tl.scenes[idx - 1].scene : null,
  };
}

export function getActiveSceneAtTime(project: StoryProject, timeSec: number): ActiveSceneInfo {
  const tl = getTimeline(project);
  if (tl.scenes.length === 0) {
    throw new Error('Project has no scenes');
  }
  const idx = findSceneIndexAt(tl, Math.max(0, timeSec));
  return resolveSceneAt(tl, idx, timeSec);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawPartBadge(ctx: CanvasRenderingContext2D, label: string) {
  const text = label.trim().toUpperCase();
  if (!text) return;

  ctx.save();
  ctx.font = '800 32px "Plus Jakarta Sans", system-ui, sans-serif';
  const metrics = ctx.measureText(text);
  const padX = 28;
  const badgeW = Math.max(150, metrics.width + padX * 2);
  const badgeH = 54;
  const x = (CANVAS_WIDTH - badgeW) / 2;
  const y = 112;

  ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 4;

  const grad = ctx.createLinearGradient(x, y, x, y + badgeH);
  grad.addColorStop(0, '#dc2b38');
  grad.addColorStop(1, '#b71926');
  ctx.fillStyle = grad;
  drawRoundedRect(ctx, x, y, badgeW, badgeH, badgeH / 2);
  ctx.fill();

  ctx.shadowColor = 'transparent';
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, CANVAS_WIDTH / 2, y + badgeH / 2 + 1.5);
  ctx.restore();
}

function wrapCaptionLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines.slice(0, 3);
}

function drawToBeContinued(ctx: CanvasRenderingContext2D, label: string, alpha: number) {
  if (alpha <= 0.001) return;
  const text = label.trim();
  if (!text) return;

  ctx.save();
  ctx.globalAlpha = clamp01(alpha);
  ctx.font = '800 42px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const metrics = ctx.measureText(text);
  const padX = 34;
  const pillW = Math.max(230, metrics.width + padX * 2);
  const pillH = 76;
  const x = (CANVAS_WIDTH - pillW) / 2;
  const centerY = CANVAS_HEIGHT * 0.645;
  const y = centerY - pillH / 2;

  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 5;
  ctx.fillStyle = 'rgba(15, 18, 21, 0.84)';
  drawRoundedRect(ctx, x, y, pillW, pillH, pillH / 2);
  ctx.fill();

  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = 'rgba(245, 184, 46, 0.85)';
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, x, y, pillW, pillH, pillH / 2);
  ctx.stroke();

  ctx.fillStyle = '#fff7e6';
  ctx.fillText(text, CANVAS_WIDTH / 2, centerY + 1.5);
  ctx.restore();
}

function drawCaption(
  ctx: CanvasRenderingContext2D,
  text: string,
  popProgress: number,
  compact = false
) {
  const clean = text.trim();
  if (!clean) return;

  ctx.save();
  const scale = 0.88 + 0.12 * (1 - Math.pow(1 - popProgress, 3));
  // Staged market shots frame the vendor's face and the counter goods higher up,
  // so their captions sit closer to the bottom edge in a slightly smaller size.
  const yCenter = CANVAS_HEIGHT * (compact ? 0.925 : 0.775);
  const fontSize = compact ? 42 : 50;
  const lineHeight = compact ? 50 : 58;
  const maxWidth = CANVAS_WIDTH - (compact ? 104 : 92);
  const strokeWidth = compact ? 12 : 14;

  ctx.translate(CANVAS_WIDTH / 2, yCenter);
  ctx.scale(scale, scale);

  ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", "Fredoka", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  const lines = wrapCaptionLines(ctx, clean, maxWidth);
  const startY = -((lines.length - 1) * lineHeight) / 2;

  lines.forEach((line, idx) => {
    const y = startY + idx * lineHeight;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 4;
    ctx.strokeStyle = '#0d0d0d';
    ctx.lineWidth = strokeWidth;
    ctx.strokeText(line, 0, y);

    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(line, 0, y);
  });

  ctx.restore();
}

function pickProduceColor(text: string): string {
  const lower = text.toLowerCase();
  if (/bread|tinapay|loaf|loaves|pan\b|bun/.test(lower)) return '#d99242';
  if (/fish|isda|bangus|tilapia/.test(lower)) return '#7cb2d1';
  if (/apple|mansanas|tomato|kamatis|berry|berries|strawberry/.test(lower)) return '#e04c3d';
  if (/banana|saging|corn|mais|lemon/.test(lower)) return '#f2cf43';
  if (/flower|bulaklak|rose|petal/.test(lower)) return '#f56b89';
  if (/rice|palay|bigas|grain/.test(lower)) return '#edd48c';
  if (/coin|gold|ginto|barya|treasure/.test(lower)) return '#ffd43b';
  if (/vegetable|gulay|leaf|leaves|dahon|herb/.test(lower)) return '#66b849';
  return '#ffa826';
}

function easeInOutSmooth(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function applyTransitionToState(
  state: WorldAnimState,
  tr: ObjectTransition,
  progress: number
): void {
  if (!tr || tr.type === 'none' || !tr.target) return;
  const target = tr.target.toLowerCase();
  const p = easeInOutSmooth(progress);

  const isChest = /chest|box|baul|treasure|kayamanan|crate\s*of\s*gold|coffer/.test(target);
  const isFire = /fire|campfire|apoy|siga|flame|bonfire|stove|kalan/.test(target);
  const isLantern = /lantern|lamp|parol|lampara|ilaw|gasera|candle|kandila|torch/.test(target);
  const isFlower = /flower|bulaklak|garden|hardin|blossom|plant|halaman/.test(target);
  const isWell = /\bwell\b|balon/.test(target);
  const isBoat = /boat|bangka|canoe|ship/.test(target);
  const isBasketOrGoods =
    /basket|kaing|bayong|mango|mangga|fruit|prutas|paninda|goods|bread|tinapay|fish|isda|harvest|ani|sack|sako|bag|crate|food|pagkain/.test(
      target
    ) ||
    ((tr.type === 'fill_to_empty' || tr.type === 'empty_to_fill') &&
      !isChest &&
      !isFire &&
      !isLantern &&
      !isFlower &&
      !isWell &&
      !isBoat);

  if (isBasketOrGoods && (tr.type === 'fill_to_empty' || tr.type === 'empty_to_fill')) {
    state.showGoodsBasket = true;
    state.basketItemColor = pickProduceColor(target);
    state.basketFill = tr.type === 'fill_to_empty' ? 1 - p : p;
  } else if (isBasketOrGoods && (tr.type === 'appear' || tr.type === 'disappear')) {
    state.showGoodsBasket = true;
    state.basketItemColor = pickProduceColor(target);
    state.basketAppear = tr.type === 'appear' ? p : 1 - p;
  } else if (isChest) {
    if (tr.type === 'closed_to_open') state.chestOpen = p;
    else if (tr.type === 'open_to_closed') state.chestOpen = 1 - p;
    else if (tr.type === 'fill_to_empty') state.chestCoinsFill = 1 - p;
    else if (tr.type === 'empty_to_fill') state.chestCoinsFill = p;
    else if (tr.type === 'appear') state.treasureAppear = p;
    else if (tr.type === 'disappear') state.treasureAppear = 1 - p;
  } else if (isFire) {
    if (tr.type === 'dim_to_bright') state.campfireLevel = p;
    else if (tr.type === 'bright_to_dim') state.campfireLevel = 1 - p;
    else if (tr.type === 'appear') state.campfireAppear = p;
    else if (tr.type === 'disappear') state.campfireAppear = 1 - p;
  } else if (isLantern) {
    if (tr.type === 'dim_to_bright') state.lanternLevel = p;
    else if (tr.type === 'bright_to_dim') state.lanternLevel = 1 - p;
    else if (tr.type === 'appear') state.lanternPostAppear = p;
    else if (tr.type === 'disappear') state.lanternPostAppear = 1 - p;
  } else if (isFlower) {
    if (tr.type === 'empty_to_fill' || tr.type === 'appear') state.flowerBloom = p;
    else if (tr.type === 'fill_to_empty' || tr.type === 'disappear') state.flowerBloom = 1 - p;
  } else if (isWell) {
    if (tr.type === 'appear') state.wellAppear = p;
    else if (tr.type === 'disappear') state.wellAppear = 1 - p;
  } else if (isBoat) {
    if (tr.type === 'appear') state.boatAppear = p;
    else if (tr.type === 'disappear') state.boatAppear = 1 - p;
  }
}

function resolveTimelineState(
  tl: Timeline,
  sceneIndex: number,
  activeChunkIndex: number,
  chunkProgress: number
): {
  resolvedLocation?: string;
  resolvedLocationType?: LocationType;
  resolvedTimeOfDay?: TimeOfDay;
  resolvedWeatherCondition?: WeatherCondition;
  animState: WorldAnimState;
} {
  const animState: WorldAnimState = {
    basketFill: 1,
    basketItemColor: '#ffa826',
    showGoodsBasket: false,
    chestOpen: 0,
    chestCoinsFill: 1,
    campfireLevel: 1,
    lanternLevel: 1,
    flowerBloom: 1,
    basketAppear: 1,
    treasureAppear: 1,
    campfireAppear: 1,
    lanternPostAppear: 1,
    flowersAppear: 1,
    wellAppear: 1,
    boatAppear: 1,
  };

  let resolvedLocation: string | undefined;
  let resolvedLocationType: LocationType | undefined;
  let resolvedTimeOfDay: TimeOfDay | undefined;
  let resolvedWeatherCondition: WeatherCondition | undefined;

  for (let sIdx = 0; sIdx <= sceneIndex; sIdx++) {
    const sc = tl.scenes[sIdx].scene;
    const chunks = tl.scenes[sIdx].chunks;
    const maxC = sIdx === sceneIndex ? activeChunkIndex : chunks.length - 1;
    if (chunks.length === 0 || maxC < 0) {
      if (sIdx < sceneIndex || activeChunkIndex < 0) {
        if (resolvedLocation === undefined) resolvedLocation = sc.location;
        if (resolvedLocationType === undefined) resolvedLocationType = sc.locationType;
        if (resolvedTimeOfDay === undefined) resolvedTimeOfDay = sc.timeOfDay;
        if (resolvedWeatherCondition === undefined) resolvedWeatherCondition = sc.weatherCondition;
      }
      continue;
    }

    for (let cIdx = 0; cIdx <= maxC; cIdx++) {
      const ch = chunks[cIdx];
      const cue = ch?.visualCue;
      const isCurrent = sIdx === sceneIndex && cIdx === activeChunkIndex;
      const isFirstGlobal = sIdx === 0 && cIdx === 0;

      if (cue) {
        if (isFirstGlobal || cue.mentionsLocation !== false || resolvedLocation === undefined) {
          resolvedLocation = cue.location || sc.location;
          resolvedLocationType = cue.locationType || sc.locationType;
        }
        if (isFirstGlobal || cue.mentionsTime !== false || resolvedTimeOfDay === undefined) {
          resolvedTimeOfDay = cue.timeOfDay || sc.timeOfDay;
        }
        if (isFirstGlobal || cue.mentionsWeather !== false || resolvedWeatherCondition === undefined) {
          resolvedWeatherCondition = cue.weatherCondition || sc.weatherCondition;
        }

        if (
          cue.importantObjects &&
          cue.importantObjects.length > 0 &&
          animState.basketItemColor === '#ffa826'
        ) {
          animState.basketItemColor = pickProduceColor(cue.importantObjects.join(' '));
        }

        if (cue.objectTransition && cue.objectTransition.type !== 'none') {
          applyTransitionToState(animState, cue.objectTransition, isCurrent ? chunkProgress : 1);
        }
      } else {
        if (isFirstGlobal || resolvedLocation === undefined) {
          resolvedLocation = sc.location;
          resolvedLocationType = sc.locationType;
        }
        if (isFirstGlobal || resolvedTimeOfDay === undefined) {
          resolvedTimeOfDay = sc.timeOfDay;
        }
        if (isFirstGlobal || resolvedWeatherCondition === undefined) {
          resolvedWeatherCondition = sc.weatherCondition;
        }
      }
    }
  }

  // Pre-roll / lead-in silence before the scene's first phrase: use this scene's own setting.
  if (activeChunkIndex < 0 && sceneIndex >= 0) {
    const sc = tl.scenes[sceneIndex].scene;
    resolvedLocation = sc.location;
    resolvedLocationType = sc.locationType;
    resolvedTimeOfDay = sc.timeOfDay;
    resolvedWeatherCondition = sc.weatherCondition;
  }

  return {
    resolvedLocation,
    resolvedLocationType,
    resolvedTimeOfDay,
    resolvedWeatherCondition,
    animState,
  };
}

/**
 * Builds the deterministic market staging state for a selling scene: which buyer
 * slot is active, how full the counter display is and how the vendor reaches.
 */
function resolveMarketStage(tlScene: TimelineScene, localTime: number): MarketStageState | null {
  const plan = tlScene.market;
  if (!plan) return null;
  const sales = Math.max(1, plan.saleCount);
  const slotSec = Math.max(0.5, plan.preRollSec / sales);
  const t = Math.max(0, localTime);
  const key = `${tlScene.index}:${plan.goodsColor}:${sales}`;

  if (t < plan.preRollSec) {
    const saleIndex = Math.min(sales - 1, Math.floor(t / slotSec));
    const buyerT = Math.min(slotSec, t - saleIndex * slotSec);
    // Goods leave the display tray when the vendor hands the bag over (~1.15-1.65 s).
    const exchange = smooth01((buyerT - 1.15) / 0.5);
    const displayFill = clamp01(1 - (saleIndex + exchange) / sales);
    const vendorReachRight = bump(buyerT, 1.08, 1.3, 1.62, 1.92);
    const vendorReachLeft = bump(buyerT, 0.68, 0.9, 1.12, 1.38);
    return {
      saleIndex,
      buyerT,
      buyerVisible: true,
      displayFill,
      vendorReachRight,
      vendorReachLeft,
      soldOut: false,
      goodsColor: plan.goodsColor,
      key,
    };
  }

  return {
    saleIndex: -1,
    buyerT: SALE_SEC,
    buyerVisible: false,
    displayFill: 0,
    vendorReachRight: 0,
    vendorReachLeft: 0,
    soldOut: true,
    goodsColor: plan.goodsColor,
    key,
  };
}

/**
 * Resolves the walk-home state for a scene from its timeline plan: when the
 * walk starts, when he reaches his door, the stride phase, and the end-card fade.
 */
function resolveWalkHomeState(
  tl: Timeline,
  tlScene: TimelineScene,
  localTime: number
): WalkHomeState | null {
  const plan = tlScene.walkHome;
  const chunks = tlScene.chunks;
  if (!plan || chunks.length === 0) return null;
  const firstIdx = Math.max(0, Math.min(plan.firstChunkIndex, chunks.length - 1));
  const arrivalIdx = Math.max(firstIdx, Math.min(plan.arrivalChunkIndex, chunks.length - 1));
  const firstChunk = chunks[firstIdx];
  const arrivalChunk = chunks[arrivalIdx];
  const single = firstIdx === arrivalIdx;
  const walkStart = firstChunk.localStartSec;
  const arriveStart = single
    ? arrivalChunk.localStartSec + (arrivalChunk.localEndSec - arrivalChunk.localStartSec) * 0.52
    : arrivalChunk.localStartSec;
  const arriveEnd = arrivalChunk.localEndSec;
  const arrivalDur = Math.max(0.2, arriveEnd - arriveStart);
  const travelSec = Math.max(0.45, arriveStart - walkStart);
  const key = `${tlScene.index}:${firstIdx}:${arrivalIdx}`;
  const isFinalShot =
    tlScene.index === tl.scenes.length - 1 && arrivalIdx === chunks.length - 1;
  let endCardAlpha = 0;
  if (isFinalShot && arrivalDur >= 0.8 && localTime > arriveStart) {
    // Leave a clean beat for the three-quarter smile at the door before the card fades in.
    const endStart = arriveStart + Math.min(arrivalDur * 0.72, arrivalDur - 0.5);
    const fade = Math.min(0.28, Math.max(0.12, (arriveEnd - endStart) * 0.45));
    endCardAlpha = smooth01(clamp01((localTime - endStart) / fade));
  }

  if (localTime < arriveStart) {
    const elapsed = Math.max(0, localTime - walkStart);
    return {
      mode: 'walk',
      progress: clamp01(elapsed / travelSec),
      phase: elapsed * Math.PI * 2 * WALK_CYCLE_FREQ,
      arrivalT: 0,
      arrivalDur,
      travelSec,
      endCardAlpha: 0,
      expression: 'happy',
      key,
    };
  }
  return {
    mode: 'arrive',
    progress: 1,
    phase: travelSec * Math.PI * 2 * WALK_CYCLE_FREQ,
    arrivalT: Math.max(0, localTime - arriveStart),
    arrivalDur,
    travelSec,
    endCardAlpha,
    expression: 'happy',
    key,
  };
}

/** Paints one complete shot (3D world + bottom contrast gradient) into `ctx`. */
function paintShot(
  ctx: CanvasRenderingContext2D,
  pixelWidth: number,
  pixelHeight: number,
  project: StoryProject,
  tl: Timeline,
  sceneIndex: number,
  globalTime: number,
  audioLevel: number,
  scale: number
): void {
  const info = resolveSceneAt(tl, sceneIndex, globalTime);
  const {
    scene,
    sceneProgress,
    activeChunk,
    activeChunkIndex,
    chunkProgress,
  } = info;
  const tlScene = tl.scenes[info.sceneIndex];

  const {
    resolvedLocation,
    resolvedLocationType,
    resolvedTimeOfDay,
    resolvedWeatherCondition,
    animState,
  } = resolveTimelineState(tl, info.sceneIndex, activeChunkIndex, chunkProgress);

  const marketSceneStaged = Boolean(tlScene.market);
  // Location is chosen from the meaning of the active script line (palengke,
  // farm field, walk home, ...), falling back to the scene's own setting.
  const place = resolveLinePlace(scene, tlScene.chunks, activeChunkIndex, marketSceneStaged);
  const walkHomeShot = place.environment === 'walk_home' && Boolean(tlScene.walkHome);
  const walkState = walkHomeShot ? resolveWalkHomeState(tl, tlScene, info.localTime) : null;
  const staged = marketSceneStaged && !walkHomeShot;
  const stage = staged ? resolveMarketStage(tlScene, info.localTime) : null;
  const inPreRoll = staged && info.localTime < tlScene.preRollSec - 1e-4;

  const cue = activeChunk?.visualCue;
  const effLocType =
    place.locationType || resolvedLocationType || cue?.locationType || scene.locationType;
  // Walk-home takes its time of day from the walking line / its own scene, never
  // from an unrelated earlier scene's cached "morning" mood.
  let effTime: TimeOfDay | undefined = walkHomeShot
    ? (cue?.timeOfDay && cue.mentionsTime !== false ? cue.timeOfDay : undefined) ||
      scene.timeOfDay ||
      resolvedTimeOfDay
    : resolvedTimeOfDay || cue?.timeOfDay || scene.timeOfDay;
  if (
    place.environment === 'farm_field' &&
    effTime !== 'night' &&
    effTime !== 'dusk' &&
    effTime !== 'sunset' &&
    isEarlyMorningField(scene, info.activeCaption)
  ) {
    // Scripts that say "maagang gumigising" / sunrise get real sunrise light.
    effTime = 'dawn';
  }
  const effWeatherCond = walkHomeShot
    ? (cue?.weatherCondition && cue.mentionsWeather !== false ? cue.weatherCondition : undefined) ||
      scene.weatherCondition ||
      resolvedWeatherCondition
    : resolvedWeatherCondition || cue?.weatherCondition || scene.weatherCondition;
  const effLocation = resolvedLocation || cue?.location || scene.location;

  const derivedBg: BackgroundId = walkHomeShot
    ? effTime === 'night' || effTime === 'dusk'
      ? 'night_village'
      : effTime === 'sunset'
        ? 'sunset_farm'
        : 'village_farm'
    : effTime === 'night' || effTime === 'dusk'
      ? 'night_village'
      : effTime === 'sunset'
        ? 'sunset_farm'
        : place.environment === 'palengke'
          ? 'town_market'
          : place.environment === 'farm_field'
            ? 'village_farm'
            : place.kind === 'home'
              ? 'hut_interior'
              : place.kind === 'yard'
                ? 'village_farm'
                : effLocType === 'market_town' || effLocType === 'city_street'
                  ? 'town_market'
                  : effLocType === 'hut_home'
                    ? 'hut_interior'
                    : scene.background;

  const effWeatherFx =
    effWeatherCond === 'rainy' || effWeatherCond === 'stormy'
      ? 'rain'
      : cue?.weather || scene.weather;

  let effExpression = inPreRoll ? 'happy' : cue?.expression || scene.expression;
  let effPose = inPreRoll ? 'idle' : cue?.pose || scene.pose;
  let effProp = inPreRoll ? 'none' : cue?.prop || scene.prop;
  if (walkHomeShot) {
    // Walk-home always walks with the lantern + empty bayong, never waves.
    if (walkState?.mode === 'arrive') effExpression = 'happy';
    effPose = 'walking';
    effProp = 'lantern';
  } else if (staged) {
    // Vendor belongs to his stall: no carried basket, no walking off behind the counter.
    if (effProp === 'basket') effProp = 'none';
    if (effPose === 'carrying' || effPose === 'walking') effPose = 'idle';
    void effExpression;
  }

  const effectiveScene: StoryScene = {
    ...scene,
    background: derivedBg,
    environment: place.environment,
    location: effLocation,
    locationType: effLocType,
    timeOfDay: effTime,
    weatherCondition: effWeatherCond,
    mood: cue?.mood || scene.mood,
    importantObjects:
      cue?.importantObjects && cue.importantObjects.length > 0
        ? cue.importantObjects
        : scene.importantObjects,
    visibleActions:
      cue?.visibleActions && cue.visibleActions.length > 0
        ? cue.visibleActions
        : scene.visibleActions,
    expression: effExpression,
    pose: effPose,
    prop: effProp,
    weather: effWeatherFx,
    sweatDrops: typeof cue?.sweatDrops === 'boolean' ? cue.sweatDrops : scene.sweatDrops,
  };

  const effectiveChar: CharacterStyle = {
    ...project.character,
    ...(scene.characterOverride || {}),
  };

  const worldAnim: WorldAnimState = {
    ...animState,
    marketStage: stage,
    walkHome: walkState,
  };

  const world = getThreeWorld();
  world.setRenderScale(scale);
  const webglCanvas = world.render(
    effectiveScene,
    effectiveChar,
    globalTime,
    sceneProgress,
    audioLevel,
    worldAnim
  );

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, pixelWidth, pixelHeight);
  ctx.scale(scale, scale);
  ctx.drawImage(webglCanvas, 0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

  // Subtle bottom contrast gradient so outlined captions stay crisp against bright dirt path
  const vig = ctx.createLinearGradient(0, CANVAS_HEIGHT * 0.64, 0, CANVAS_HEIGHT);
  vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vig.addColorStop(1, 'rgba(0, 0, 0, 0.22)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, CANVAS_HEIGHT * 0.64, CANVAS_WIDTH, CANVAS_HEIGHT * 0.36);
  ctx.restore();
}

/** Tasteful localized end card for the final walk-home shot. */
function drawEndCard(
  ctx: CanvasRenderingContext2D,
  project: StoryProject,
  alpha: number,
  timeSec: number
) {
  if (alpha <= 0.001) return;
  const W = CANVAS_WIDTH;
  const H = CANVAS_HEIGHT;
  ctx.save();
  ctx.globalAlpha = clamp01(alpha);

  // Deep night-navy backdrop with a warm hearth-like glow
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#071124');
  bg.addColorStop(0.55, '#0e1d3b');
  bg.addColorStop(1, '#1b2b49');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(W * 0.5, H * 0.64, 10, W * 0.5, H * 0.64, W * 0.7);
  glow.addColorStop(0, 'rgba(255,190,105,0.30)');
  glow.addColorStop(0.45, 'rgba(255,160,80,0.10)');
  glow.addColorStop(1, 'rgba(255,150,70,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Deterministic star field (softly twinkling)
  for (let i = 0; i < 64; i++) {
    const r1 = Math.abs(Math.sin(i * 12.9898 + 4.1)) % 1;
    const r2 = Math.abs(Math.sin(i * 78.233 + 1.7)) % 1;
    const sx = 26 + r1 * (W - 52);
    const sy = 40 + r2 * (H * 0.62);
    const rad = 0.8 + ((i * 7) % 5) * 0.32;
    const tw = 0.5 + 0.35 * Math.sin(timeSec * 1.4 + i * 2.17);
    ctx.fillStyle = `rgba(255,240,210,${(0.35 + 0.5 * Math.abs(tw)).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(sx, sy, rad, 0, Math.PI * 2);
    ctx.fill();
    if (i % 11 === 0) {
      ctx.strokeStyle = 'rgba(255,236,196,0.45)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(sx - rad * 3.2, sy);
      ctx.lineTo(sx + rad * 3.2, sy);
      ctx.moveTo(sx, sy - rad * 3.2);
      ctx.lineTo(sx, sy + rad * 3.2);
      ctx.stroke();
    }
  }

  // Gentle layered hill silhouettes along the bottom
  for (let layer = 0; layer < 2; layer++) {
    ctx.fillStyle = layer === 0 ? 'rgba(10,22,44,0.72)' : 'rgba(5,12,26,0.85)';
    const base = H * (0.83 + layer * 0.07);
    ctx.beginPath();
    ctx.moveTo(0, H);
    ctx.lineTo(0, base);
    ctx.bezierCurveTo(W * 0.22, base - 52, W * 0.36, base + 24, W * 0.55, base - 18);
    ctx.bezierCurveTo(W * 0.72, base - 52, W * 0.86, base + 22, W, base - 26);
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();
  }

  const cx = W / 2;
  const title = (project.title || '').trim();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 46px "Plus Jakarta Sans", system-ui, sans-serif';
  const lines = wrapCaptionLines(ctx, title, W - 120);
  const lineH = 60;
  const ornamentY = 438;
  const titleTop = 506;
  const titleBottom = titleTop + Math.max(1, lines.length) * lineH;

  // Top ornament: thin gold lines + diamond
  ctx.strokeStyle = 'rgba(255,210,138,0.72)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx - 98, ornamentY);
  ctx.lineTo(cx - 22, ornamentY);
  ctx.moveTo(cx + 22, ornamentY);
  ctx.lineTo(cx + 98, ornamentY);
  ctx.stroke();
  ctx.fillStyle = '#ffd58a';
  ctx.save();
  ctx.translate(cx, ornamentY);
  ctx.rotate(Math.PI / 4);
  ctx.fillRect(-6, -6, 12, 12);
  ctx.restore();

  // Title with subtle warm shadow
  ctx.save();
  ctx.font = '800 46px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = '#fff7e6';
  lines.forEach((ln, i) => {
    ctx.fillText(ln, cx, titleTop + i * lineH + lineH / 2 - 4);
  });
  ctx.restore();

  // Divider under the title
  const divY = titleBottom + 24;
  ctx.strokeStyle = 'rgba(255,210,138,0.45)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - 70, divY);
  ctx.lineTo(cx + 70, divY);
  ctx.stroke();
  ctx.fillStyle = '#ffd58a';
  ctx.beginPath();
  ctx.arc(cx, divY, 4, 0, Math.PI * 2);
  ctx.fill();

  // Localized end label
  const isEnglish = /english/i.test(project.language || '');
  const endLabel = isEnglish ? 'THE END' : 'WAKAS';
  ctx.font = '800 34px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillStyle = '#ffd58a';
  ctx.shadowColor = 'rgba(0,0,0,0.4)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 3;
  ctx.fillText(endLabel.split('').join('\u2009'), cx, divY + 78);
  ctx.restore();
}

/**
 * Renders one frame into `ctx`.
 * @param renderScale 1 for the 720×1280 preview canvas, or 1.5 when `ctx` is a
 * 1080×1920 export canvas. The whole 720×1280 drawing (Three.js world, badge,
 * captions) is scaled by this factor so the layout stays pixel-identical.
 */
export function renderFrame(
  ctx: CanvasRenderingContext2D,
  project: StoryProject,
  timeSec: number,
  audioLevel: number,
  renderScale = 1
): ActiveSceneInfo {
  const tl = getTimeline(project);
  if (tl.scenes.length === 0) {
    throw new Error('Project has no scenes');
  }
  const scale = Math.max(0.25, Math.min(3, renderScale));
  const pixelWidth = Math.round(CANVAS_WIDTH * scale);
  const pixelHeight = Math.round(CANVAS_HEIGHT * scale);
  worldRenderScale = scale;

  // Crossfade: centered on each scene boundary (0.25 s before + 0.25 s after).
  let cfFrom = -1;
  let cfTo = -1;
  let cfMix = 0;
  let cfBoundary = 0;
  for (let k = 0; k < tl.scenes.length - 1; k++) {
    const b = tl.scenes[k].endSec;
    if (timeSec >= b - CROSSFADE_HALF_SEC && timeSec < b + CROSSFADE_HALF_SEC) {
      cfFrom = k;
      cfTo = k + 1;
      cfBoundary = b;
      cfMix = smooth01((timeSec - (b - CROSSFADE_HALF_SEC)) / CROSSFADE_SEC);
      break;
    }
  }

  const primaryIdx = cfFrom >= 0 ? (timeSec < cfBoundary ? cfFrom : cfTo) : findSceneIndexAt(tl, Math.max(0, timeSec));
  const info = resolveSceneAt(tl, primaryIdx, timeSec);
  const tlPrimary = tl.scenes[primaryIdx];
  const primaryPlace = resolveLinePlace(
    tlPrimary.scene,
    tlPrimary.chunks,
    info.activeChunkIndex,
    Boolean(tlPrimary.market)
  );
  const compactCaption =
    Boolean(tlPrimary.market) ||
    primaryPlace.environment === 'farm_field' ||
    primaryPlace.environment === 'walk_home';

  const isMultiPart = typeof project.partCount === 'number' && project.partCount > 1;
  const isNonFinalPart =
    isMultiPart &&
    typeof project.partIndex === 'number' &&
    project.partIndex < (project.partCount || 1) - 1;

  let endCardAlpha = 0;
  if (
    !isNonFinalPart &&
    cfFrom < 0 &&
    primaryPlace.environment === 'walk_home' &&
    tlPrimary.walkHome &&
    tlPrimary.index === tl.scenes.length - 1 &&
    tlPrimary.walkHome.arrivalChunkIndex === tlPrimary.chunks.length - 1
  ) {
    const walkState = resolveWalkHomeState(tl, tlPrimary, info.localTime);
    if (walkState) endCardAlpha = walkState.endCardAlpha;
  }

  if (cfFrom >= 0) {
    if (!shotCanvasA) shotCanvasA = document.createElement('canvas');
    if (!shotCanvasB) shotCanvasB = document.createElement('canvas');
    for (const cv of [shotCanvasA, shotCanvasB]) {
      if (cv.width !== pixelWidth || cv.height !== pixelHeight) {
        cv.width = pixelWidth;
        cv.height = pixelHeight;
      }
    }
    const ctxA = shotCanvasA.getContext('2d');
    const ctxB = shotCanvasB.getContext('2d');
    if (ctxA && ctxB) {
      paintShot(ctxA, pixelWidth, pixelHeight, project, tl, cfFrom, timeSec, audioLevel, scale);
      paintShot(ctxB, pixelWidth, pixelHeight, project, tl, cfTo, timeSec, audioLevel, scale);

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, pixelWidth, pixelHeight);
      ctx.drawImage(shotCanvasA, 0, 0, pixelWidth, pixelHeight);
      ctx.globalAlpha = cfMix;
      ctx.drawImage(shotCanvasB, 0, 0, pixelWidth, pixelHeight);
      ctx.restore();
    }
  } else {
    paintShot(ctx, pixelWidth, pixelHeight, project, tl, primaryIdx, timeSec, audioLevel, scale);
  }

  // Overlay badge + captions (following the primary shot).
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.scale(scale, scale);

  // End card fades in over the final walk-home arrival beat and replaces badge/captions.
  if (endCardAlpha > 0.001) {
    drawEndCard(ctx, project, endCardAlpha, timeSec);
  }
  if (endCardAlpha <= 0.015) {
    // Red PART badge centered at top
    drawPartBadge(ctx, project.partLabel);

    // Bold outlined viral captions (lower + smaller in staged market / field / walk shots)
    drawCaption(ctx, info.activeCaption, info.captionPopProgress, compactCaption);
  }

  // Non-final parts end with a short "Itutuloy..." / "To be continued..." card.
  if (isNonFinalPart) {
    const continueStart = Math.max(0, tl.durationSec - 1.5);
    const continueAlpha = smooth01((timeSec - continueStart) / 0.4);
    if (continueAlpha > 0.001) {
      const isEnglish = /english/i.test(project.language || '');
      drawToBeContinued(ctx, isEnglish ? 'To be continued...' : 'Itutuloy...', continueAlpha);
    }
  }
  ctx.restore();

  return info;
}
