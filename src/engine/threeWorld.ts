import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  BackgroundId,
  CharacterExpression,
  CharacterStyle,
  LocationType,
  SceneMood,
  StoryScene,
  TimeOfDay,
  WeatherCondition,
} from '../types/story';
import { createCharacterRig, CharacterRig, WALK_SPEED } from './character3d';
import {
  buildCoinMesh,
  buildHeroStall,
  buildPurchaseBag,
  createBuyerRig,
  HeroStallRig,
  BuyerRig,
} from './market3d';
import { bump, clamp01, smooth01 } from './timeline';

export const THREE_WIDTH = 720;
export const THREE_HEIGHT = 1280;
/** World z where the walker stops right in front of his own front steps. */
export const WALK_STOP_Z = -12.0;

/** Per-frame walk-home staging state (planted-foot walk to the door + arrival smile). */
export interface WalkHomeState {
  mode: 'walk' | 'arrive';
  /** 0 -> 1 along the lane toward home. */
  progress: number;
  /** Stride phase in radians (frozen once he reaches the door). */
  phase: number;
  /** Seconds since the arrival beat began. */
  arrivalT: number;
  /** Length of the arrival beat (seconds). */
  arrivalDur: number;
  /** Total walking time from the start of the walk to arrival. */
  travelSec: number;
  /** End-card overlay alpha (0 when not the final walk-home shot). */
  endCardAlpha: number;
  /** Expression to show once he is at the door. */
  expression: CharacterExpression;
  key: string;
}

/** Per-frame staging state for a selling scene (vendor stall + sequential buyers). */
export interface MarketStageState {
  /** 0-based sale slot currently happening (-1 once all sales are done). */
  saleIndex: number;
  /** Seconds inside the active buyer's 3 s slot [0, 3). */
  buyerT: number;
  /** Buyer is on screen during the sale pre-roll. */
  buyerVisible: boolean;
  /** Display fill 1 -> 0 as sales happen (0 once sold out). */
  displayFill: number;
  /** Vendor right arm handing goods to the buyer (0..1). */
  vendorReachRight: number;
  /** Vendor left arm receiving payment (0..1). */
  vendorReachLeft: number;
  /** All sales finished: display is empty. */
  soldOut: boolean;
  /** Display goods tint (mangoes default golden yellow). */
  goodsColor: string;
  /** Distinct key for the staged scene (lets the world reset cached props). */
  key: string;
}

export interface WorldAnimState {
  basketFill: number;
  basketItemColor: string;
  showGoodsBasket: boolean;
  chestOpen: number;
  chestCoinsFill: number;
  campfireLevel: number;
  lanternLevel: number;
  flowerBloom: number;
  basketAppear: number;
  treasureAppear: number;
  campfireAppear: number;
  lanternPostAppear: number;
  flowersAppear: number;
  wellAppear: number;
  boatAppear: number;
  /** When present, the shot is staged as vendor stall + counter + buyer. */
  marketStage?: MarketStageState | null;
  /** When present, the shot is the dedicated walk-home lane shot. */
  walkHome?: WalkHomeState | null;
}

interface MoodConfig {
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  /** Strength of the warm halo painted into the sky dome around the sun / moon */
  skyGlow: number;
  fogColor: string;
  fogNear: number;
  fogFar: number;
  sunColor: string;
  sunIntensity: number;
  sunPos: [number, number, number];
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  cloudTop: string;
  cloudBottom: string;
  mtnNear: string;
  mtnMid: string;
  mtnFar: string;
  hutGlow: number;
  showStars: boolean;
  sunDiscOpacity: number;
  sunDiscColor: string;
}

const MOODS: Record<BackgroundId, MoodConfig> = {
  village_farm: {
    skyTop: '#2b78cf',
    skyMid: '#6fb6ec',
    skyHorizon: '#f5e7c9',
    skyGlow: 0.55,
    fogColor: '#c9e0ea',
    fogNear: 32,
    fogFar: 160,
    sunColor: '#fff0cc',
    sunIntensity: 1.9,
    sunPos: [14, 20, 14],
    hemiSky: '#bfe2ff',
    hemiGround: '#7f6a42',
    hemiIntensity: 0.85,
    cloudTop: '#ffffff',
    cloudBottom: '#d3e6f6',
    mtnNear: '#3e9348',
    mtnMid: '#3c8580',
    mtnFar: '#6b9bbd',
    hutGlow: 0.35,
    showStars: false,
    sunDiscOpacity: 0.9,
    sunDiscColor: '#fff4c8',
  },
  sunset_farm: {
    skyTop: '#4b4f9c',
    skyMid: '#e98c6e',
    skyHorizon: '#ffd98f',
    skyGlow: 0.95,
    fogColor: '#ecb7a0',
    fogNear: 30,
    fogFar: 150,
    sunColor: '#ffbe7d',
    sunIntensity: 1.9,
    sunPos: [-12, 10, -22],
    hemiSky: '#ffd2a8',
    hemiGround: '#6a4c30',
    hemiIntensity: 0.85,
    cloudTop: '#fff0dc',
    cloudBottom: '#e4b29d',
    mtnNear: '#437a4a',
    mtnMid: '#566e94',
    mtnFar: '#8d8cba',
    hutGlow: 2.2,
    showStars: false,
    sunDiscOpacity: 0.98,
    sunDiscColor: '#ffe3a0',
  },
  hut_interior: {
    skyTop: '#2e7bd0',
    skyMid: '#74b9eb',
    skyHorizon: '#f6e8ca',
    skyGlow: 0.5,
    fogColor: '#cbe0e9',
    fogNear: 32,
    fogFar: 158,
    sunColor: '#ffefd2',
    sunIntensity: 1.85,
    sunPos: [-10, 18, 12],
    hemiSky: '#c8e8ff',
    hemiGround: '#82663f',
    hemiIntensity: 0.85,
    cloudTop: '#ffffff',
    cloudBottom: '#d5e7f6',
    mtnNear: '#40954a',
    mtnMid: '#3f8781',
    mtnFar: '#6f9cbe',
    hutGlow: 1.1,
    showStars: false,
    sunDiscOpacity: 0.85,
    sunDiscColor: '#fff5ce',
  },
  town_market: {
    skyTop: '#2b7ad3',
    skyMid: '#6db4ec',
    skyHorizon: '#ffe7bd',
    skyGlow: 0.6,
    fogColor: '#cfe0e9',
    fogNear: 32,
    fogFar: 160,
    sunColor: '#fff0cc',
    sunIntensity: 1.9,
    sunPos: [14, 22, 14],
    hemiSky: '#c2e4ff',
    hemiGround: '#836a45',
    hemiIntensity: 0.85,
    cloudTop: '#ffffff',
    cloudBottom: '#d6e8f7',
    mtnNear: '#3f9348',
    mtnMid: '#3c857f',
    mtnFar: '#6b9abd',
    hutGlow: 0.3,
    showStars: false,
    sunDiscOpacity: 0.88,
    sunDiscColor: '#fff5cc',
  },
  night_village: {
    skyTop: '#070f24',
    skyMid: '#132750',
    skyHorizon: '#2f4c7c',
    skyGlow: 0.3,
    fogColor: '#1d3157',
    fogNear: 30,
    fogFar: 150,
    sunColor: '#a9c9ff',
    sunIntensity: 0.95,
    sunPos: [-14, 20, -14],
    hemiSky: '#4d76b5',
    hemiGround: '#241f19',
    hemiIntensity: 0.5,
    cloudTop: '#6c85ab',
    cloudBottom: '#3b547c',
    mtnNear: '#1d4034',
    mtnMid: '#1b3e55',
    mtnFar: '#2e5178',
    hutGlow: 3.2,
    showStars: true,
    sunDiscOpacity: 0.98,
    sunDiscColor: '#f4f0da',
  },
};

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createPathTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const res = 1024;
  const c = document.createElement('canvas');
  c.width = res;
  c.height = res;
  const ctx = c.getContext('2d')!;
  // Draw in a 512-unit space at 2x resolution so the foreground lane stays crisp in portrait HD
  ctx.scale(res / size, res / size);
  const rand = mulberry32(101);

  // Warm packed-earth lane with a deeper green grass fringe on both shoulders
  const edgeGrad = ctx.createLinearGradient(0, 0, size, 0);
  edgeGrad.addColorStop(0.0, '#4c8c34');
  edgeGrad.addColorStop(0.05, '#5f9a3c');
  edgeGrad.addColorStop(0.1, '#7f9a49');
  edgeGrad.addColorStop(0.16, '#a3945a');
  edgeGrad.addColorStop(0.23, '#bb9661');
  edgeGrad.addColorStop(0.5, '#c9a370');
  edgeGrad.addColorStop(0.77, '#bb9661');
  edgeGrad.addColorStop(0.84, '#a3945a');
  edgeGrad.addColorStop(0.9, '#7f9a49');
  edgeGrad.addColorStop(0.95, '#5f9a3c');
  edgeGrad.addColorStop(1.0, '#4c8c34');
  ctx.fillStyle = edgeGrad;
  ctx.fillRect(0, 0, size, size);

  // Two soft wheel-worn ruts with sunlit crowns between them
  for (const cx of [size * 0.37, size * 0.63]) {
    const rut = ctx.createLinearGradient(cx - 22, 0, cx + 22, 0);
    rut.addColorStop(0.0, 'rgba(104, 74, 42, 0)');
    rut.addColorStop(0.5, 'rgba(104, 74, 42, 0.24)');
    rut.addColorStop(1.0, 'rgba(104, 74, 42, 0)');
    ctx.fillStyle = rut;
    ctx.fillRect(cx - 22, 0, 44, size);
    ctx.fillStyle = 'rgba(250, 232, 198, 0.14)';
    ctx.fillRect(cx - 30, 0, 5, size);
  }

  // Soft dusty patches & sun-bleached worn spots
  for (let i = 0; i < 72; i++) {
    const x = 96 + rand() * (size - 192);
    const y = rand() * size;
    const rx = 20 + rand() * 42;
    const ry = 30 + rand() * 70;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(140, 102, 62, 0.13)' : 'rgba(240, 220, 184, 0.1)';
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Organic grass tufts & fine blades creeping in along both shoulders
  for (let i = 0; i < 190; i++) {
    const left = i % 2 === 0;
    const x = left ? 12 + rand() * 74 : size - 12 - rand() * 74;
    const y = rand() * size;
    ctx.fillStyle =
      rand() > 0.5 ? 'rgba(56, 122, 40, 0.38)' : 'rgba(112, 164, 56, 0.34)';
    ctx.beginPath();
    ctx.ellipse(x, y, 7 + rand() * 13, 5 + rand() * 9, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // Fine grass blades breaking up the straight shoulder edge
  for (let i = 0; i < 340; i++) {
    const left = i % 2 === 0;
    const x = left ? 8 + rand() * 84 : size - 8 - rand() * 84;
    const y = rand() * size;
    const len = 5 + rand() * 9;
    const lean = (left ? 1 : -1) * (rand() - 0.25) * 5;
    ctx.strokeStyle =
      rand() > 0.5 ? 'rgba(52, 116, 38, 0.55)' : 'rgba(138, 184, 70, 0.5)';
    ctx.lineWidth = 1.2 + rand() * 1.1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + lean * 0.4, y - len * 0.6, x + lean, y - len);
    ctx.stroke();
  }

  // Fine grit, embedded pebbles (with tiny contact shadows) & scattered dry leaves
  for (let i = 0; i < 1100; i++) {
    const x = 92 + rand() * (size - 184);
    const y = rand() * size;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(108, 78, 44, 0.2)' : 'rgba(255, 242, 214, 0.2)';
    ctx.beginPath();
    ctx.arc(x, y, 0.7 + rand() * 2.0, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 64; i++) {
    const x = 105 + rand() * (size - 210);
    const y = rand() * size;
    const rx = 2.2 + rand() * 4.2;
    const ry = 1.5 + rand() * 2.6;
    const rot = rand() * Math.PI;
    ctx.fillStyle = 'rgba(78, 56, 34, 0.28)';
    ctx.beginPath();
    ctx.ellipse(x + 0.7, y + 0.9, rx, ry, rot, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = rand() > 0.5 ? 'rgba(128, 120, 110, 0.72)' : 'rgba(214, 204, 184, 0.78)';
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 248, 232, 0.5)';
    ctx.beginPath();
    ctx.ellipse(x - rx * 0.25, y - ry * 0.3, rx * 0.36, ry * 0.32, rot, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 34; i++) {
    const x = 80 + rand() * (size - 160);
    const y = rand() * size;
    ctx.fillStyle =
      rand() > 0.5 ? 'rgba(232, 176, 62, 0.55)' : 'rgba(222, 108, 70, 0.45)';
    ctx.beginPath();
    ctx.ellipse(x, y, 3 + rand() * 3, 1.6 + rand() * 1.6, rand() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 14);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createFieldGroundTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rand = mulberry32(202);

  // Lush sunlit meadow green with layered tonal variation
  ctx.fillStyle = '#69ab40';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 150; i++) {
    const x = rand() * size;
    const y = rand() * size;
    ctx.fillStyle =
      rand() > 0.48 ? 'rgba(150, 200, 78, 0.2)' : 'rgba(62, 124, 46, 0.2)';
    ctx.beginPath();
    ctx.ellipse(x, y, 16 + rand() * 44, 10 + rand() * 30, rand() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fine grass blade strokes for a hand-painted storybook feel
  for (let i = 0; i < 1100; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 4 + rand() * 9;
    ctx.strokeStyle =
      rand() > 0.5 ? 'rgba(52, 108, 36, 0.26)' : 'rgba(168, 212, 96, 0.24)';
    ctx.lineWidth = 1 + rand() * 1.2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rand() - 0.5) * 5, y - len);
    ctx.stroke();
  }

  // Sparse tiny wildflower specks
  const fleckColors = ['#ffffff', '#ffe36e', '#ffb3c4', '#ffd08a'];
  for (let i = 0; i < 80; i++) {
    const x = rand() * size;
    const y = rand() * size;
    ctx.fillStyle = fleckColors[Math.floor(rand() * fleckColors.length)];
    ctx.globalAlpha = 0.55 + rand() * 0.3;
    ctx.beginPath();
    ctx.arc(x, y, 1.2 + rand() * 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(12, 12);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createThatchTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rand = mulberry32(303);

  ctx.fillStyle = '#d9ad4c';
  ctx.fillRect(0, 0, size, size);

  // Subtle horizontal nipa shingle rows
  for (let row = 0; row < 12; row++) {
    const y = row * (size / 12);
    ctx.fillStyle = 'rgba(112, 74, 24, 0.22)';
    ctx.fillRect(0, y, size, 6);
  }

  for (let i = 0; i < 580; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 22 + rand() * 48;
    ctx.strokeStyle =
      rand() > 0.55 ? '#efd073' : rand() > 0.25 ? '#b38430' : '#855c1d';
    ctx.lineWidth = 2 + rand() * 2.2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rand() - 0.5) * 12, y + len);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createSawaliWallTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#c89855';
  ctx.fillRect(0, 0, size, size);

  const step = 16;
  for (let y = 0; y < size; y += step) {
    for (let x = 0; x < size; x += step) {
      const even = (x / step + y / step) % 2 === 0;
      ctx.fillStyle = even ? '#d9af6f' : '#b28141';
      ctx.fillRect(x + 1, y + 1, step - 2, step - 2);
      ctx.strokeStyle = 'rgba(110, 70, 28, 0.45)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, step - 1, step - 1);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 192;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(38, 24, 10, 0.52)');
  grad.addColorStop(0.38, 'rgba(42, 27, 12, 0.34)');
  grad.addColorStop(0.7, 'rgba(42, 27, 12, 0.12)');
  grad.addColorStop(1.0, 'rgba(42, 27, 12, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(c);
}

/**
 * Smooth, layered rounded mountain ridge built via displaced smooth sine mounds —
 * completely replacing flat triangular cones.
 */
function buildRoundedMountainRidge(
  width: number,
  depth: number,
  peaks: Array<{ cx: number; cz: number; rx: number; rz: number; h: number }>,
  material: THREE.MeshStandardMaterial
): THREE.Mesh {
  const segX = 64;
  const segZ = 18;
  const geo = new THREE.PlaneGeometry(width, depth, segX, segZ);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  const heights = new Float32Array(pos.count);
  let maxY = 0.001;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    let y = 0;

    for (const p of peaks) {
      const dx = (x - p.cx) / p.rx;
      const dz = (z - p.cz) / p.rz;
      const d2 = dx * dx + dz * dz;
      // Smooth Gaussian dome shape = soft rounded cartoon mountain peak!
      y += p.h * Math.exp(-d2 * 1.65);
    }

    // Gentle organic undulation across shoulders
    y += (Math.sin(x * 0.14) * 0.5 + 0.5) * 1.15 * Math.min(1, y / 4);
    // Pin front and back edges smoothly down into the valley floor
    const zEdge = 1 - Math.pow(Math.abs(z) / (depth * 0.5), 2.4);
    y *= Math.max(0, zEdge);

    const h = Math.max(0, y - 0.6);
    heights[i] = h;
    if (h > maxY) maxY = h;
    pos.setY(i, y - 0.6);
  }

  // Height-based painterly gradient baked into vertex colors: cooler and deeper at
  // the foot of each ridge, sun-warmed and lighter toward the rounded peaks, with
  // soft brush-like tonal patches so big hills never read as flat plastic.
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const h = heights[i];
    const t = Math.pow(Math.min(1, h / maxY), 0.72);
    const patch = Math.sin(x * 0.21 + h * 0.35) * 0.035 + Math.sin(x * 0.53 - h * 0.2) * 0.02;
    colors[i * 3] = 0.74 + t * 0.38 + patch;
    colors[i * 3 + 1] = 0.81 + t * 0.27 + patch;
    colors[i * 3 + 2] = 0.88 + t * 0.14 + patch * 0.5;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.receiveShadow = false;
  mesh.castShadow = false;
  return mesh;
}

/**
 * Curved rice stalk cluster (3 fanned curved blades pivoted at y = 0)
 * so fields look genuinely dense, lush, and soft.
 */
function createRiceClumpGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const bladeConfigs = [
    { yaw: 0.0, lean: 0.28, w: 0.068, h: 1.12 },
    { yaw: 2.15, lean: 0.34, w: 0.062, h: 1.0 },
    { yaw: -2.05, lean: 0.3, w: 0.064, h: 1.05 },
  ];

  const segs = 3;
  let vOffset = 0;

  for (const b of bladeConfigs) {
    const cosY = Math.cos(b.yaw);
    const sinY = Math.sin(b.yaw);

    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const y = t * b.h;
      const out = Math.pow(t, 2.0) * b.lean;
      const hw = (1 - t * 0.78) * b.w;

      // Local left/right points rotated by yaw
      const lx = -hw * cosY - out * sinY;
      const lz = -hw * sinY + out * cosY;
      const rx = hw * cosY - out * sinY;
      const rz = hw * sinY + out * cosY;

      positions.push(lx, y, lz, rx, y, rz);
      uvs.push(0, t, 1, t);

      if (i < segs) {
        const k = vOffset + i * 2;
        indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    vOffset += (segs + 1) * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createMangoFruitGeometry(): THREE.BufferGeometry {
  const pts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.11, 0.05),
    new THREE.Vector2(0.16, 0.16),
    new THREE.Vector2(0.13, 0.28),
    new THREE.Vector2(0.06, 0.37),
    new THREE.Vector2(0.0, 0.4),
  ];
  const geo = new THREE.LatheGeometry(pts, 12);
  geo.rotateZ(Math.PI);
  return geo;
}

/**
 * Rich, fuller Bahay Kubo positioned cleanly on the left showing walls,
 * window with awning shutter, bamboo doorway, porch, front stairs, stilts, and thick thatched roof.
 */
function buildBahayKubo(
  thatchTex: THREE.CanvasTexture,
  sawaliTex: THREE.CanvasTexture
): { group: THREE.Group; windowMat: THREE.MeshStandardMaterial } {
  const group = new THREE.Group();

  const bambooMat = new THREE.MeshStandardMaterial({ color: '#c99b52', roughness: 0.74 });
  const darkBambooMat = new THREE.MeshStandardMaterial({ color: '#7d5426', roughness: 0.86 });
  const sawaliMat = new THREE.MeshStandardMaterial({ map: sawaliTex, roughness: 0.88 });
  const thatchMat = new THREE.MeshStandardMaterial({
    map: thatchTex,
    roughness: 0.96,
    side: THREE.DoubleSide,
  });
  const windowMat = new THREE.MeshStandardMaterial({
    color: '#634329',
    emissive: '#ffbc59',
    emissiveIntensity: 0.45,
    roughness: 0.52,
  });

  // 4 Bamboo stilts + diagonal brace poles resting flush on y = 0
  const stiltGeo = new THREE.CylinderGeometry(0.12, 0.14, 1.55, 10);
  for (const [sx, sz] of [
    [-1.45, -1.2],
    [1.45, -1.2],
    [-1.45, 1.2],
    [1.45, 1.2],
  ]) {
    const stilt = new THREE.Mesh(stiltGeo, darkBambooMat);
    stilt.position.set(sx, 0.77, sz);
    stilt.castShadow = true;
    stilt.receiveShadow = true;
    group.add(stilt);
  }
  // Cross slats under stilts
  const skirtFront = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.12, 0.12), bambooMat);
  skirtFront.position.set(0, 0.7, 1.2);
  group.add(skirtFront);

  // Raised wooden platform deck & wide porch
  const deck = new THREE.Mesh(new THREE.BoxGeometry(3.55, 0.22, 3.35), bambooMat);
  deck.position.set(0, 1.58, 0.28);
  deck.castShadow = true;
  deck.receiveShadow = true;
  group.add(deck);

  // Woven sawali bamboo walls
  const walls = new THREE.Mesh(new THREE.BoxGeometry(3.05, 2.08, 2.55), sawaliMat);
  walls.position.set(0, 2.7, -0.04);
  walls.castShadow = true;
  walls.receiveShadow = true;
  group.add(walls);

  // Vertical bamboo corner framing poles for crisp bahay kubo craftsmanship
  const trimGeo = new THREE.CylinderGeometry(0.08, 0.08, 2.18, 8);
  for (const [tx, tz] of [
    [-1.53, 1.24],
    [1.53, 1.24],
    [-1.53, -1.32],
    [1.53, -1.32],
  ]) {
    const trim = new THREE.Mesh(trimGeo, darkBambooMat);
    trim.position.set(tx, 2.7, tz);
    group.add(trim);
  }

  // Doorway facing path + dark frame
  const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.5, 0.08), darkBambooMat);
  doorFrame.position.set(-0.62, 2.4, 1.24);
  group.add(doorFrame);
  const doorInner = new THREE.Mesh(new THREE.BoxGeometry(0.76, 1.36, 0.09), new THREE.MeshStandardMaterial({ color: '#452b18', roughness: 0.9 }));
  doorInner.position.set(-0.62, 2.36, 1.25);
  group.add(doorInner);

  // Prominent front window with bamboo mullions & propped awning shutter
  const winFrameFront = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.92, 0.08), darkBambooMat);
  winFrameFront.position.set(0.68, 2.74, 1.24);
  group.add(winFrameFront);
  const frontWin = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.74, 0.09), windowMat);
  frontWin.position.set(0.68, 2.74, 1.25);
  group.add(frontWin);
  // Window sill bar & cross mullion
  const frontMullionV = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.76, 0.11), darkBambooMat);
  frontMullionV.position.set(0.68, 2.74, 1.26);
  group.add(frontMullionV);
  const frontShutter = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.08, 0.72), thatchMat);
  frontShutter.position.set(0.68, 3.16, 1.56);
  frontShutter.rotation.x = 0.34;
  frontShutter.castShadow = true;
  group.add(frontShutter);

  // Side window facing viewer/path
  const sideWinFrame = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.92, 1.02), darkBambooMat);
  sideWinFrame.position.set(1.53, 2.74, 0.0);
  group.add(sideWinFrame);
  const sideWin = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.74, 0.84), windowMat);
  sideWin.position.set(1.54, 2.74, 0.0);
  group.add(sideWin);
  const sideShutter = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.08, 0.98), thatchMat);
  sideShutter.position.set(1.86, 3.14, 0.0);
  sideShutter.rotation.z = -0.34;
  sideShutter.castShadow = true;
  group.add(sideShutter);

  // Thick overhanging thatched nipa gable roof
  const roofSlopeGeo = new THREE.BoxGeometry(4.75, 0.28, 3.25);
  const leftSlope = new THREE.Mesh(roofSlopeGeo, thatchMat);
  leftSlope.position.set(0, 4.5, -1.04);
  leftSlope.rotation.x = -0.68;
  leftSlope.castShadow = true;
  leftSlope.receiveShadow = true;
  group.add(leftSlope);

  const rightSlope = new THREE.Mesh(roofSlopeGeo, thatchMat);
  rightSlope.position.set(0, 4.5, 0.99);
  rightSlope.rotation.x = 0.68;
  rightSlope.castShadow = true;
  rightSlope.receiveShadow = true;
  group.add(rightSlope);

  // Gable sawali triangle wall filler
  const gableShape = new THREE.Shape();
  gableShape.moveTo(-1.35, 0);
  gableShape.lineTo(1.35, 0);
  gableShape.lineTo(0, 1.78);
  gableShape.closePath();
  const gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: 3.04, bevelEnabled: false });
  gableGeo.rotateY(Math.PI / 2);
  const gable = new THREE.Mesh(gableGeo, sawaliMat);
  gable.position.set(-1.52, 3.72, 0.0);
  gable.castShadow = true;
  group.add(gable);

  // Bamboo ridge beam cap
  const ridge = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 4.9, 8), darkBambooMat);
  ridge.rotation.z = Math.PI / 2;
  ridge.position.set(0, 5.48, -0.02);
  ridge.castShadow = true;
  group.add(ridge);

  // Clear visible front wooden bamboo stairs + handrails
  for (let i = 0; i < 4; i++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.11, 0.28), darkBambooMat);
    step.position.set(-0.62, 0.3 + i * 0.38, 2.75 - i * 0.26);
    step.castShadow = true;
    step.receiveShadow = true;
    group.add(step);
  }
  const railGeo = new THREE.CylinderGeometry(0.065, 0.065, 2.05, 8);
  for (const rx of [-1.1, -0.14]) {
    const rail = new THREE.Mesh(railGeo, bambooMat);
    rail.position.set(rx, 0.85, 2.38);
    rail.rotation.x = -0.58;
    rail.castShadow = true;
    group.add(rail);
  }

  // Porch railing along right half
  const pPostGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.86, 8);
  for (const px of [0.15, 0.9, 1.6]) {
    const post = new THREE.Mesh(pPostGeo, bambooMat);
    post.position.set(px, 2.06, 1.84);
    post.castShadow = true;
    group.add(post);
  }
  const porchTopRail = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.08, 0.08), darkBambooMat);
  porchTopRail.position.set(0.88, 2.46, 1.84);
  group.add(porchTopRail);

  // Cute potted plant beside stairs
  const pot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24, 0.16, 0.34, 12),
    new THREE.MeshStandardMaterial({ color: '#c4643f', roughness: 0.78 })
  );
  pot.position.set(0.85, 0.17, 2.42);
  pot.castShadow = true;
  group.add(pot);
  const bush = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.3, 2),
    new THREE.MeshStandardMaterial({ color: '#459e3c', roughness: 0.82 })
  );
  bush.position.set(0.85, 0.46, 2.42);
  bush.castShadow = true;
  group.add(bush);

  return { group, windowMat };
}

function buildMangoTree(seed: number, withMangoes: boolean): { group: THREE.Group; canopy: THREE.Group } {
  const rand = mulberry32(seed);
  const group = new THREE.Group();
  const canopy = new THREE.Group();

  const trunkMat = new THREE.MeshStandardMaterial({ color: '#754e2e', roughness: 0.94 });

  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.2, 1.5, 0.08),
    new THREE.Vector3(-0.08, 3.0, -0.05),
    new THREE.Vector3(-0.18, 4.35, 0.04),
  ]);
  const trunk = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.4, 10, false), trunkMat);
  trunk.castShadow = true;
  trunk.receiveShadow = true;
  group.add(trunk);

  const rootBase = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.78, 0.85, 10), trunkMat);
  rootBase.position.y = 0.42;
  rootBase.castShadow = true;
  rootBase.receiveShadow = true;
  group.add(rootBase);

  // Forked branches
  const branchEnds: Array<[number, number, number]> = [
    [-1.25, 4.9, 0.45],
    [1.15, 4.95, -0.35],
    [0.05, 5.4, 0.75],
    [-0.4, 5.05, -0.95],
  ];
  for (const end of branchEnds) {
    const bc = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.08, 3.4, 0),
      new THREE.Vector3(end[0] * 0.5, 4.25, end[2] * 0.5),
      new THREE.Vector3(end[0], end[1], end[2]),
    ]);
    const branch = new THREE.Mesh(new THREE.TubeGeometry(bc, 6, 0.19, 7, false), trunkMat);
    branch.castShadow = true;
    group.add(branch);
  }

  // Fuller, rounder cartoon foliage canopy (softer natural mango greens)
  const leafColors = ['#3fa643', '#52ba45', '#348f3c', '#63c44d', '#3e9c40'];
  const lobeData: Array<[number, number, number, number]> = [
    [0, 5.55, 0, 1.85],
    [-1.25, 5.0, 0.42, 1.38],
    [1.18, 5.05, -0.22, 1.42],
    [-0.45, 5.15, 1.05, 1.32],
    [0.52, 5.2, 0.95, 1.24],
    [0, 6.42, 0.08, 1.35],
    [-0.95, 5.65, -0.82, 1.25],
    [0.9, 5.7, -0.85, 1.22],
    [-0.2, 5.95, 0.9, 1.1],
  ];
  const lobeGeo = new THREE.SphereGeometry(1, 14, 12);
  lobeData.forEach(([lx, ly, lz, s], idx) => {
    const lobe = new THREE.Mesh(
      lobeGeo,
      new THREE.MeshStandardMaterial({
        color: leafColors[idx % leafColors.length],
        roughness: 0.82,
      })
    );
    lobe.position.set(lx, ly, lz);
    lobe.scale.set(
      s * (0.98 + rand() * 0.14),
      s * (0.8 + rand() * 0.14),
      s * (0.98 + rand() * 0.14)
    );
    lobe.castShadow = true;
    lobe.receiveShadow = true;
    canopy.add(lobe);
  });

  if (withMangoes) {
    const mangoGeo = createMangoFruitGeometry();
    const mangoColors = ['#ffa629', '#ffbf3b', '#f59220'];
    const spots: Array<[number, number, number]> = [
      [-1.18, 4.18, 0.85],
      [-0.55, 4.28, 1.35],
      [0.18, 4.22, 1.42],
      [0.85, 4.25, 0.95],
      [-0.85, 4.82, 1.2],
      [0.58, 4.85, 1.15],
    ];
    spots.forEach(([mx, my, mz], idx) => {
      const m = new THREE.Mesh(
        mangoGeo,
        new THREE.MeshStandardMaterial({
          color: mangoColors[idx % mangoColors.length],
          roughness: 0.45,
        })
      );
      m.position.set(mx, my, mz);
      m.scale.setScalar(0.85 + rand() * 0.3);
      m.castShadow = true;
      canopy.add(m);
    });
  }

  group.add(canopy);
  return { group, canopy };
}

/**
 * Lush tropical banana plant clump with arched broad paddle leaves.
 */
function buildBananaPlant(seed: number): THREE.Group {
  const rand = mulberry32(seed);
  const group = new THREE.Group();

  const stemMat = new THREE.MeshStandardMaterial({ color: '#588c32', roughness: 0.82 });
  const leafMat = new THREE.MeshStandardMaterial({
    color: '#52b83e',
    roughness: 0.7,
    side: THREE.DoubleSide,
  });

  // Curved broad banana leaf geometry
  const leafGeo = new THREE.PlaneGeometry(0.68, 2.35, 3, 7);
  const lp = leafGeo.attributes.position;
  for (let i = 0; i < lp.count; i++) {
    const t = Math.max(0, Math.min(1, (lp.getY(i) + 1.175) / 2.35)); // 0..1 base to tip
    const x = lp.getX(i);
    const widthProfile = Math.sin(Math.pow(t, 0.7) * Math.PI);
    lp.setX(i, x * (0.25 + widthProfile * 0.95));
    // Arch gracefully outward and droop at tip
    lp.setY(i, t * 1.45 - Math.pow(t, 2.2) * 0.65);
    lp.setZ(i, t * 1.45 + Math.abs(x) * 0.14);
  }
  leafGeo.computeVertexNormals();

  // Main & secondary green pseudostems
  const stemConfigs: Array<[number, number, number]> = [
    [0, 0, 1.0],
    [0.42, -0.25, 0.72],
  ];
  for (const [ox, oz, sc] of stemConfigs) {
    const h = 1.65 * sc;
    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11 * sc, 0.17 * sc, h, 8),
      stemMat
    );
    stem.position.set(ox, h / 2, oz);
    stem.castShadow = true;
    group.add(stem);

    const leaves = sc > 0.85 ? 6 : 4;
    for (let i = 0; i < leaves; i++) {
      const leaf = new THREE.Mesh(leafGeo, leafMat);
      leaf.position.set(ox, h * 0.92, oz);
      leaf.rotation.y = (i / leaves) * Math.PI * 2 + rand() * 0.35;
      leaf.rotation.x = 0.08 + rand() * 0.22;
      leaf.scale.setScalar(sc * (0.85 + rand() * 0.25));
      leaf.castShadow = true;
      group.add(leaf);
    }
  }

  return group;
}

function buildCoconutPalm(seed: number): THREE.Group {
  const rand = mulberry32(seed);
  const group = new THREE.Group();
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#876542', roughness: 0.92 });
  const leanX = (rand() - 0.5) * 1.35;
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(leanX * 0.45, 2.7, 0.1),
    new THREE.Vector3(leanX, 6.1, (rand() - 0.5) * 0.4),
  ]);
  const trunk = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.21, 8, false), trunkMat);
  trunk.castShadow = true;
  group.add(trunk);

  const top = curve.getPoint(1);

  // Small cluster of coconuts under fronds
  const cocoGeo = new THREE.SphereGeometry(0.18, 8, 8);
  const cocoMat = new THREE.MeshStandardMaterial({ color: '#6b4d23', roughness: 0.82 });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const coco = new THREE.Mesh(cocoGeo, cocoMat);
    coco.position.set(top.x + Math.cos(a) * 0.24, top.y - 0.22, top.z + Math.sin(a) * 0.24);
    group.add(coco);
  }

  const frondMat = new THREE.MeshStandardMaterial({
    color: '#3ca841',
    roughness: 0.78,
    side: THREE.DoubleSide,
  });
  const frondGeo = new THREE.PlaneGeometry(0.66, 2.9, 2, 6);
  const fp = frondGeo.attributes.position;
  for (let i = 0; i < fp.count; i++) {
    const t = Math.max(0, Math.min(1, (fp.getY(i) + 1.45) / 2.9));
    const w = Math.sin(t * Math.PI);
    fp.setX(i, fp.getX(i) * (0.2 + w * 0.95));
    fp.setY(i, t * 0.95 - Math.pow(t, 2.1) * 1.15);
    fp.setZ(i, t * 2.45);
  }
  frondGeo.computeVertexNormals();

  for (let i = 0; i < 8; i++) {
    const frond = new THREE.Mesh(frondGeo, frondMat);
    frond.position.copy(top);
    frond.rotation.y = (i / 8) * Math.PI * 2 + rand() * 0.2;
    frond.rotation.x = 0.05 + rand() * 0.16;
    frond.castShadow = true;
    group.add(frond);
  }

  return group;
}

/**
 * Cute 3D cartoon carabao (water buffalo) grazing peacefully far in the back paddy field.
 */
function buildCarabao(): { group: THREE.Group; head: THREE.Group; tail: THREE.Object3D } {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: '#3d4249', roughness: 0.9 });
  const bellyMat = new THREE.MeshStandardMaterial({ color: '#56585c', roughness: 0.92 });
  const snoutMat = new THREE.MeshStandardMaterial({ color: '#6b6260', roughness: 0.78 });
  const hornMat = new THREE.MeshStandardMaterial({ color: '#34302c', roughness: 0.5 });
  const hoofMat = new THREE.MeshStandardMaterial({ color: '#23201d', roughness: 0.7 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: '#100d0b', roughness: 0.35 });
  const glintMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
  const ropeMat = new THREE.MeshStandardMaterial({ color: '#b98a4e', roughness: 0.85 });

  // Rounded barrel body with a soft grey belly and a shoulder hump
  const torso = new THREE.Mesh(new THREE.SphereGeometry(0.62, 20, 16), bodyMat);
  torso.scale.set(1.62, 0.98, 0.95);
  torso.position.set(0, 1.02, 0);
  torso.castShadow = true;
  torso.receiveShadow = true;
  group.add(torso);
  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.52, 16, 12), bellyMat);
  belly.scale.set(1.45, 0.62, 0.86);
  belly.position.set(0.0, 0.78, 0);
  group.add(belly);
  const hump = new THREE.Mesh(new THREE.SphereGeometry(0.36, 14, 12), bodyMat);
  hump.scale.set(1.05, 0.86, 0.86);
  hump.position.set(0.52, 1.34, 0);
  hump.castShadow = true;
  group.add(hump);

  // 4 sturdy legs with dark hooves resting flush on y = 0
  const legGeo = new THREE.CylinderGeometry(0.16, 0.12, 0.86, 10);
  const hoofGeo = new THREE.CylinderGeometry(0.135, 0.155, 0.14, 10);
  for (const [lx, lz] of [
    [-0.56, 0.3],
    [-0.56, -0.3],
    [0.54, 0.3],
    [0.54, -0.3],
  ]) {
    const leg = new THREE.Mesh(legGeo, bodyMat);
    leg.position.set(lx, 0.5, lz);
    leg.castShadow = true;
    group.add(leg);
    const hoof = new THREE.Mesh(hoofGeo, hoofMat);
    hoof.position.set(lx, 0.07, lz);
    group.add(hoof);
  }

  // Neck bridge from shoulder to head
  const neck = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 0.34, 6, 12), bodyMat);
  neck.position.set(0.86, 1.2, 0);
  neck.rotation.z = 1.02;
  group.add(neck);

  // Head pivot for gentle grazing bob
  const head = new THREE.Group();
  head.position.set(0.98, 1.22, 0);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.38, 16, 12), bodyMat);
  skull.scale.set(1.18, 0.94, 0.9);
  skull.position.set(0.2, 0.04, 0);
  skull.castShadow = true;
  head.add(skull);

  // Soft muzzle with nostrils + braided rope halter
  const snout = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 12), snoutMat);
  snout.scale.set(1.12, 0.8, 0.94);
  snout.position.set(0.54, -0.07, 0);
  head.add(snout);
  const nostrilGeo = new THREE.SphereGeometry(0.038, 8, 6);
  for (const side of [-1, 1]) {
    const nostril = new THREE.Mesh(nostrilGeo, hoofMat);
    nostril.scale.set(0.7, 1, 0.9);
    nostril.position.set(0.775, -0.03, side * 0.085);
    head.add(nostril);
  }
  const halter = new THREE.Mesh(new THREE.TorusGeometry(0.243, 0.024, 6, 18), ropeMat);
  halter.rotation.y = Math.PI / 2;
  halter.scale.set(1, 0.82, 1);
  halter.position.set(0.52, -0.06, 0);
  head.add(halter);

  // Eyes with a tiny catch-light
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 8), eyeMat);
    eye.position.set(0.35, 0.11, side * 0.265);
    head.add(eye);
    const glint = new THREE.Mesh(new THREE.SphereGeometry(0.016, 6, 5), glintMat);
    glint.position.set(0.385, 0.13, side * 0.295);
    head.add(glint);
  }

  // Iconic sweeping curved carabao horns!
  for (const side of [-1, 1]) {
    const hCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.06, 0.22, side * 0.2),
      new THREE.Vector3(-0.16, 0.33, side * 0.54),
      new THREE.Vector3(-0.46, 0.52, side * 0.72),
      new THREE.Vector3(-0.62, 0.7, side * 0.66),
    ]);
    const horn = new THREE.Mesh(new THREE.TubeGeometry(hCurve, 12, 0.062, 7, false), hornMat);
    head.add(horn);
    const hornTip = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), hornMat);
    hornTip.position.set(-0.62, 0.7, side * 0.66);
    head.add(hornTip);

    // Floppy ears tucked under the horn bases
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), bodyMat);
    ear.scale.set(0.82, 0.42, 1.3);
    ear.position.set(0.1, 0.02, side * 0.4);
    ear.rotation.z = 0.25;
    head.add(ear);
  }
  group.add(head);

  // Swishing tail with a fluffy dark tuft
  const tail = new THREE.Group();
  tail.position.set(-0.98, 0.92, 0);
  const tailShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.05, 0.66, 7), bodyMat);
  tailShaft.position.y = -0.32;
  tailShaft.rotation.z = 0.22;
  tail.add(tailShaft);
  const tuft = new THREE.Mesh(new THREE.SphereGeometry(0.1, 9, 7), hornMat);
  tuft.scale.set(0.8, 1.35, 0.8);
  tuft.position.set(0.08, -0.68, 0);
  tail.add(tuft);
  group.add(tail);

  return { group, head, tail };
}

function buildBambooFenceSide(side: -1 | 1): THREE.Group {
  const group = new THREE.Group();
  const postMat = new THREE.MeshStandardMaterial({ color: '#c49652', roughness: 0.78 });
  const nodeMat = new THREE.MeshStandardMaterial({ color: '#7d5628', roughness: 0.9 });
  const railMat = new THREE.MeshStandardMaterial({ color: '#d4a962', roughness: 0.76 });

  const postGeo = new THREE.CylinderGeometry(0.075, 0.09, 1.24, 8);
  const ringGeo = new THREE.TorusGeometry(0.082, 0.016, 6, 10);
  const zStart = 5;
  const zEnd = -42;
  const spacing = 3.4;
  const xBase = side * 2.45;

  for (let z = zStart; z >= zEnd; z -= spacing) {
    const post = new THREE.Mesh(postGeo, postMat);
    post.position.set(xBase, 0.62, z);
    post.castShadow = true;
    post.receiveShadow = true;
    group.add(post);

    for (const ry of [0.46, 0.96]) {
      const ring = new THREE.Mesh(ringGeo, nodeMat);
      ring.position.set(xBase, ry, z);
      ring.rotation.x = Math.PI / 2;
      group.add(ring);
    }

    if (z - spacing >= zEnd) {
      const railGeo = new THREE.CylinderGeometry(0.044, 0.048, spacing + 0.12, 7);
      for (const ry of [0.46, 0.95]) {
        const rail = new THREE.Mesh(railGeo, railMat);
        rail.rotation.x = Math.PI / 2;
        rail.position.set(xBase - side * 0.055, ry, z - spacing / 2);
        rail.castShadow = true;
        group.add(rail);
      }
    }
  }

  return group;
}

/**
 * Soft, fluffy, separate cartoon cloud with subtle warm underside tint.
 */
function buildSoftCloud(
  seed: number,
  topMat: THREE.MeshBasicMaterial,
  bottomMat: THREE.MeshBasicMaterial
): THREE.Group {
  const rand = mulberry32(seed);
  const group = new THREE.Group();
  const sphereGeo = new THREE.SphereGeometry(1, 18, 14);

  // Soft wide warm-tinted underside puff bed
  const base = new THREE.Mesh(sphereGeo, bottomMat);
  base.scale.set(3.55, 0.68, 1.35);
  base.position.set(0, -0.22, 0);
  group.add(base);

  // Layered billowing puffs: tall crown in the middle, smaller puffs tapering to the sides
  const puffOffsets: Array<[number, number, number]> = [
    [-2.25, 0.0, 0.7],
    [-1.62, 0.22, 0.98],
    [-0.98, 0.5, 1.34],
    [-0.28, 0.76, 1.6],
    [0.32, 0.6, 1.48],
    [1.02, 0.46, 1.3],
    [1.72, 0.16, 1.0],
    [2.32, -0.02, 0.68],
    [-1.32, -0.12, 1.1],
    [1.5, -0.12, 1.04],
    [0.02, 0.94, 1.02],
    [-0.66, 0.18, 1.24],
  ];
  for (const [px, py, s] of puffOffsets) {
    const puff = new THREE.Mesh(sphereGeo, topMat);
    puff.position.set(px + (rand() - 0.5) * 0.22, py + (rand() - 0.5) * 0.14, (rand() - 0.5) * 0.22);
    puff.scale.set(s * 1.14, s * 0.9, s * 0.86);
    group.add(puff);
  }
  return group;
}

/**
 * Simple charming V-wing bird mesh for soaring distant village birds.
 */
function buildBird(): { group: THREE.Group; leftWing: THREE.Group; rightWing: THREE.Group } {
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: '#3b4d63', side: THREE.DoubleSide });
  const wingGeo = new THREE.PlaneGeometry(0.68, 0.16);

  const leftWing = new THREE.Group();
  const lwMesh = new THREE.Mesh(wingGeo, mat);
  lwMesh.position.set(-0.34, 0, 0);
  lwMesh.rotation.x = -Math.PI / 2;
  leftWing.add(lwMesh);

  const rightWing = new THREE.Group();
  const rwMesh = new THREE.Mesh(wingGeo, mat);
  rwMesh.position.set(0.34, 0, 0);
  rwMesh.rotation.x = -Math.PI / 2;
  rightWing.add(rwMesh);

  group.add(leftWing);
  group.add(rightWing);
  return { group, leftWing, rightWing };
}

function createAwningTexture(stripeA: string, stripeB: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const stripes = 8;
  const sw = c.width / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? stripeA : stripeB;
    ctx.fillRect(i * sw, 0, sw, c.height);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Concrete/stone slab paving texture for the town palengke floor. */
function createMarketPavementTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#aaa292';
  ctx.fillRect(0, 0, 512, 512);
  const rand = mulberry32(515);
  const tones = ['#c3bbac', '#b8b0a1', '#cbc3b5', '#aea595', '#bdb4a4', '#c7bfb0'];
  const tile = 64;
  for (let row = 0; row < 8; row++) {
    for (let col = -1; col < 8; col++) {
      const offset = row % 2 === 0 ? 0 : tile * 0.5;
      const x = col * tile + offset;
      const y = row * tile;
      ctx.fillStyle = tones[Math.floor(rand() * tones.length)];
      ctx.fillRect(x + 2, y + 2, tile - 4, tile - 4);
      // Soft worn highlight + bottom shade give each slab a little thickness
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fillRect(x + 4, y + 4, tile - 8, 5);
      ctx.fillStyle = 'rgba(60,50,38,0.12)';
      ctx.fillRect(x + 4, y + tile - 9, tile - 8, 5);
      if (rand() > 0.55) {
        ctx.strokeStyle = 'rgba(74,64,52,0.24)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(x + 8 + rand() * (tile - 16), y + 8 + rand() * 12);
        ctx.lineTo(x + 12 + rand() * (tile - 24), y + tile - 12 - rand() * 16);
        ctx.stroke();
      }
    }
  }
  // Speckled grit + faint stains
  for (let i = 0; i < 900; i++) {
    const gx = rand() * 512;
    const gy = rand() * 512;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,250,238,0.16)' : 'rgba(64,54,42,0.16)';
    const s = 1 + rand() * 2.2;
    ctx.fillRect(gx, gy, s, s);
  }
  for (let i = 0; i < 8; i++) {
    const sx = rand() * 512;
    const sy = rand() * 512;
    const rad = 22 + rand() * 46;
    const gr = ctx.createRadialGradient(sx, sy, 2, sx, sy, rad);
    gr.addColorStop(0, 'rgba(78,68,54,0.10)');
    gr.addColorStop(1, 'rgba(78,68,54,0)');
    ctx.fillStyle = gr;
    ctx.fillRect(sx - rad, sy - rad, rad * 2, rad * 2);
  }
  // Grout grid lines
  ctx.strokeStyle = 'rgba(86,78,66,0.42)';
  ctx.lineWidth = 2.2;
  for (let row = 0; row <= 8; row++) {
    const y = Math.min(511, row * tile);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 9);
  tex.anisotropy = Math.min(8, maxAniso);
  return tex;
}

/** Corrugated galvanized roof texture (painted green for the market hall). */
function createCorrugatedTexture(base: string, shade: string, light: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 128, 128);
  for (let x = 0; x < 128; x += 8) {
    ctx.fillStyle = shade;
    ctx.fillRect(x, 0, 2, 128);
    ctx.fillStyle = light;
    ctx.fillRect(x + 3, 0, 2, 128);
  }
  // Subtle weathering streaks along the ribs
  const rand = mulberry32(812);
  for (let i = 0; i < 18; i++) {
    ctx.fillStyle = 'rgba(30,40,30,0.10)';
    ctx.fillRect(Math.floor(rand() * 16) * 8, rand() * 128, 2, 18 + rand() * 40);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 1);
  tex.anisotropy = 4;
  return tex;
}

/** Painted wooden signboard texture (palengke section / hall marquee). */
function createSignboardTexture(
  text: string,
  bg: string,
  fg: string,
  width = 512,
  height = 160,
  fontSize = 88
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d')!;
  // Wooden frame
  ctx.fillStyle = '#6d4727';
  ctx.fillRect(0, 0, width, height);
  const frameLines = 7;
  for (let i = 0; i < frameLines; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,225,170,0.10)' : 'rgba(40,20,6,0.16)';
    ctx.fillRect(0, 4 + i * ((height - 8) / frameLines), width, 2);
  }
  const m = Math.round(height * 0.11);
  ctx.fillStyle = bg;
  ctx.fillRect(m, m, width - m * 2, height - m * 2);
  ctx.strokeStyle = 'rgba(255,244,214,0.82)';
  ctx.lineWidth = Math.max(3, height * 0.026);
  ctx.strokeRect(m + 4, m + 4, width - m * 2 - 8, height - m * 2 - 8);
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let size = fontSize;
  ctx.font = `900 ${size}px "Arial Black", Impact, "Segoe UI", sans-serif`;
  while (ctx.measureText(text).width > width - m * 3.2 && size > 26) {
    size -= 4;
    ctx.font = `900 ${size}px "Arial Black", Impact, "Segoe UI", sans-serif`;
  }
  // Soft shadow then crisp cream lettering
  ctx.fillStyle = 'rgba(20,12,6,0.45)';
  ctx.fillText(text, width / 2 + 2, height / 2 + 3);
  ctx.fillStyle = fg;
  ctx.fillText(text, width / 2, height / 2 + 1);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Dedicated town palengke environment: paved aisle, rows of produce stalls
 * (vegetables, fruit, fish, rice), a market hall with marquee sign, flanking
 * town houses, crates, baskets, rice sacks, hanging banderitas and signboards.
 * Shared materials/geometry keep the market lightweight and deterministic.
 */
function buildMarketEnvironment(maxAniso: number): {
  group: THREE.Group;
  stallFruits: THREE.Mesh[];
} {
  const group = new THREE.Group();
  const stallFruits: THREE.Mesh[] = [];

  // ---- Shared geometry
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const unitSphere = new THREE.SphereGeometry(0.5, 10, 8);
  const unitCylinder = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
  const unitCone = new THREE.ConeGeometry(0.5, 1, 8);
  const postGeo = new THREE.CylinderGeometry(0.05, 0.06, 2.25, 7);
  const poleGeo = new THREE.CylinderGeometry(0.055, 0.07, 1, 6);
  const torusRim = new THREE.TorusGeometry(0.5, 0.055, 6, 16);

  const mesh = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    sx = 1,
    sy = 1,
    sz = 1,
    cast = false
  ): THREE.Mesh => {
    const m = new THREE.Mesh(geo, material);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.castShadow = cast;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // ---- Shared materials
  const woodMat = new THREE.MeshStandardMaterial({ color: '#9c6c3b', roughness: 0.86 });
  const lightWoodMat = new THREE.MeshStandardMaterial({ color: '#bd8c55', roughness: 0.82 });
  const darkWoodMat = new THREE.MeshStandardMaterial({ color: '#6b4622', roughness: 0.9 });
  const bambooMat = new THREE.MeshStandardMaterial({ color: '#b99a58', roughness: 0.84 });
  const crateMat = new THREE.MeshStandardMaterial({ color: '#c99b59', roughness: 0.86 });
  const crateEdgeMat = new THREE.MeshStandardMaterial({ color: '#986c36', roughness: 0.88 });
  const sackMat = new THREE.MeshStandardMaterial({ color: '#d8bf8c', roughness: 0.94 });
  const sackRimMat = new THREE.MeshStandardMaterial({ color: '#b3935f', roughness: 0.92 });
  const riceMat = new THREE.MeshStandardMaterial({ color: '#f7f1e1', roughness: 0.9 });
  const metalMat = new THREE.MeshStandardMaterial({
    color: '#b8c4cc',
    roughness: 0.42,
    metalness: 0.45,
  });
  const trayMat = new THREE.MeshStandardMaterial({ color: '#7a4b2b', roughness: 0.86 });
  const stoneMat = new THREE.MeshStandardMaterial({ color: '#c9c2b4', roughness: 0.95 });
  const plasterMat = new THREE.MeshStandardMaterial({ color: '#eee2cc', roughness: 0.9 });
  const windowMat = new THREE.MeshStandardMaterial({
    color: '#ffe6b2',
    emissive: '#ffcf7b',
    emissiveIntensity: 0.22,
    roughness: 0.5,
  });
  const frameMat = new THREE.MeshStandardMaterial({ color: '#573820', roughness: 0.88 });
  const roofRedMat = new THREE.MeshStandardMaterial({ color: '#a14b37', roughness: 0.86 });
  const roofGreenMat = new THREE.MeshStandardMaterial({ color: '#47766a', roughness: 0.86 });
  const roofBrownMat = new THREE.MeshStandardMaterial({ color: '#7a4c38', roughness: 0.88 });
  const flagMats = ['#e84a4a', '#f7c438', '#3aa1e8', '#5cc452', '#f78fb3', '#f28c3b', '#fff4df'].map(
    (color) =>
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, toneMapped: false })
  );
  const flagGeo = new THREE.ConeGeometry(0.16, 0.32, 3);
  const stringMat = new THREE.MeshBasicMaterial({ color: '#4a3d32' });

  type MarketStallCategory = 'veg' | 'fruit' | 'fish' | 'rice';
  const categoryPalette: Record<
    MarketStallCategory,
    { a: string; b: string; signBg: string; signFg: string; label: string }
  > = {
    veg: { a: '#3f8f4f', b: '#fff4df', signBg: '#245c34', signFg: '#fff6d8', label: 'GULAY' },
    fruit: { a: '#e6a42a', b: '#fff7e6', signBg: '#a45a12', signFg: '#fff6d8', label: 'PRUTAS' },
    fish: { a: '#3a86b8', b: '#f2f8fb', signBg: '#1d4e74', signFg: '#f4fbff', label: 'ISDA' },
    rice: { a: '#c84a3f', b: '#fff4df', signBg: '#7c2a24', signFg: '#fff3d6', label: 'BIGAS' },
  };
  const awningMats: Record<MarketStallCategory, THREE.MeshStandardMaterial> = {
    veg: new THREE.MeshStandardMaterial({
      map: createAwningTexture(categoryPalette.veg.a, categoryPalette.veg.b),
      roughness: 0.8,
      side: THREE.DoubleSide,
    }),
    fruit: new THREE.MeshStandardMaterial({
      map: createAwningTexture(categoryPalette.fruit.a, categoryPalette.fruit.b),
      roughness: 0.8,
      side: THREE.DoubleSide,
    }),
    fish: new THREE.MeshStandardMaterial({
      map: createAwningTexture(categoryPalette.fish.a, categoryPalette.fish.b),
      roughness: 0.8,
      side: THREE.DoubleSide,
    }),
    rice: new THREE.MeshStandardMaterial({
      map: createAwningTexture(categoryPalette.rice.a, categoryPalette.rice.b),
      roughness: 0.8,
      side: THREE.DoubleSide,
    }),
  };
  const signMats: Record<MarketStallCategory, THREE.MeshStandardMaterial> = {
    veg: new THREE.MeshStandardMaterial({
      map: createSignboardTexture('GULAY', categoryPalette.veg.signBg, categoryPalette.veg.signFg),
      roughness: 0.72,
    }),
    fruit: new THREE.MeshStandardMaterial({
      map: createSignboardTexture('PRUTAS', categoryPalette.fruit.signBg, categoryPalette.fruit.signFg),
      roughness: 0.72,
    }),
    fish: new THREE.MeshStandardMaterial({
      map: createSignboardTexture('ISDA', categoryPalette.fish.signBg, categoryPalette.fish.signFg),
      roughness: 0.72,
    }),
    rice: new THREE.MeshStandardMaterial({
      map: createSignboardTexture('BIGAS', categoryPalette.rice.signBg, categoryPalette.rice.signFg),
      roughness: 0.72,
    }),
  };
  const signGeo = new THREE.PlaneGeometry(1.16, 0.36);
  const produceMats: Record<string, THREE.MeshStandardMaterial> = {};
  const produceMat = (color: string): THREE.MeshStandardMaterial => {
    if (!produceMats[color]) {
      produceMats[color] = new THREE.MeshStandardMaterial({ color, roughness: 0.62 });
    }
    return produceMats[color];
  };

  // ---- Paved palengke floor + raised stone curbs framing the clear center aisle
  const pavementMat = new THREE.MeshStandardMaterial({
    map: createMarketPavementTexture(maxAniso),
    roughness: 0.93,
  });
  const pavement = mesh(group, new THREE.PlaneGeometry(36, 50), pavementMat, 0, 0.022, -16);
  pavement.rotation.x = -Math.PI / 2;
  pavement.receiveShadow = true;
  for (const side of [-1, 1] as const) {
    mesh(group, unitBox, stoneMat, side * 2.62, 0.055, -10.5, 0.2, 0.11, 31.0);
    // Drain channel strip hugging the curb
    const drain = mesh(group, unitBox, new THREE.MeshStandardMaterial({ color: '#8f8779', roughness: 0.95 }), side * 2.45, 0.027, -10.5, 0.12, 0.012, 31.0);
    drain.receiveShadow = true;
  }

  // ---- Small shared props
  const addCrate = (
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    w = 0.58,
    h = 0.44,
    d = 0.44,
    ry = 0
  ) => {
    const c = new THREE.Group();
    c.position.set(x, y, z);
    c.rotation.y = ry;
    mesh(c, unitBox, crateMat, 0, 0, 0, w, h, d);
    // Slatted front details
    for (const yy of [-h * 0.28, 0, h * 0.28]) {
      mesh(c, unitBox, crateEdgeMat, 0, yy, d / 2 + 0.012, w * 0.98, 0.055, 0.03);
    }
    mesh(c, unitBox, crateEdgeMat, -(w / 2 - 0.035), 0, d / 2 + 0.018, 0.06, h, 0.035);
    mesh(c, unitBox, crateEdgeMat, w / 2 - 0.035, 0, d / 2 + 0.018, 0.06, h, 0.035);
    parent.add(c);
    return c;
  };

  const addBasket = (
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    radius: number,
    height: number,
    fillColor: string
  ) => {
    const b = new THREE.Group();
    b.position.set(x, y, z);
    mesh(
      b,
      new THREE.CylinderGeometry(radius, radius * 0.72, height, 12),
      crateMat,
      0,
      height / 2,
      0
    );
    const rim = mesh(b, torusRim, crateEdgeMat, 0, height - 0.015, 0, radius * 2.06, radius * 2.06, radius * 2.06);
    rim.rotation.x = Math.PI / 2;
    const mound = mesh(b, unitSphere, produceMat(fillColor), 0, height - 0.03, 0, radius * 1.72, radius * 0.62, radius * 1.72);
    mound.rotation.y = 0.4;
    parent.add(b);
    return b;
  };

  const addRiceSack = (
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    ry = 0,
    sc = 1,
    open = true
  ) => {
    const s = new THREE.Group();
    s.position.set(x, y, z);
    s.rotation.y = ry;
    s.scale.setScalar(sc);
    mesh(s, new THREE.CylinderGeometry(0.22, 0.2, 0.46, 10), sackMat, 0, 0.23, 0);
    if (open) {
      const rim = mesh(s, torusRim, sackRimMat, 0, 0.46, 0, 0.44, 0.46, 0.44);
      rim.rotation.x = Math.PI / 2;
      mesh(s, unitSphere, riceMat, 0, 0.455, 0, 0.37, 0.13, 0.37);
    } else {
      // Tied sack ears
      mesh(s, unitCone, sackMat, -0.08, 0.5, 0, 0.16, 0.14, 0.16);
      mesh(s, unitCone, sackMat, 0.09, 0.49, 0.03, 0.15, 0.13, 0.15);
      const tie = mesh(s, torusRim, sackRimMat, 0, 0.42, 0, 0.25, 0.25, 0.25);
      tie.rotation.x = Math.PI / 2;
    }
    parent.add(s);
    return s;
  };

  const addTownHouse = (
    x: number,
    z: number,
    ry: number,
    s: number,
    wall: string,
    roofMat: THREE.Material,
    upper: string
  ) => {
    const h = new THREE.Group();
    h.position.set(x, 0, z);
    h.rotation.y = ry;
    h.scale.setScalar(s);
    const lowerMat = new THREE.MeshStandardMaterial({ color: wall, roughness: 0.92 });
    const upperMat = new THREE.MeshStandardMaterial({ color: upper, roughness: 0.9 });
    // Stone ground floor + timber upper storey with slight overhang
    mesh(h, unitBox, stoneMat, 0, 1.15, 0, 4.25, 2.3, 3.45);
    mesh(h, unitBox, stoneMat, 0, 0.28, 1.73, 4.3, 0.34, 0.08);
    mesh(h, unitBox, upperMat, 0, 3.42, 0, 4.42, 2.25, 3.56);
    mesh(h, unitBox, darkWoodMat, 0, 2.29, 0, 4.62, 0.18, 3.78);
    mesh(h, unitBox, lowerMat, 0, 2.0, 1.73, 4.3, 0.24, 0.06);
    // Front door + ground-floor window
    mesh(h, unitBox, darkWoodMat, -0.65, 1.05, 1.74, 0.86, 1.72, 0.08);
    mesh(h, unitBox, frameMat, 1.05, 1.38, 1.74, 1.1, 1.0, 0.07);
    mesh(h, unitBox, windowMat, 1.05, 1.38, 1.78, 0.94, 0.84, 0.05);
    mesh(h, unitBox, frameMat, 1.05, 1.38, 1.81, 0.08, 0.84, 0.03);
    // Capiz-style upper windows with dark wooden frames and grid mullions
    for (const wx of [-1.35, 0, 1.35]) {
      mesh(h, unitBox, frameMat, wx, 3.48, 1.8, 0.94, 1.08, 0.07);
      mesh(h, unitBox, windowMat, wx, 3.48, 1.84, 0.78, 0.92, 0.05);
      mesh(h, unitBox, frameMat, wx, 3.48, 1.87, 0.06, 0.92, 0.03);
      mesh(h, unitBox, frameMat, wx, 3.48, 1.87, 0.78, 0.07, 0.03);
    }
    // Roof: gable ridge running along X, terracotta/corrugated colored panels
    const slopeLen = 2.95;
    for (const sgn of [-1, 1] as const) {
      const panel = mesh(h, unitBox, roofMat, 0, 5.22, sgn * 1.02, 4.95, 0.14, slopeLen);
      panel.rotation.x = sgn * 0.67;
    }
    mesh(h, unitBox, roofMat, 0, 6.15, 0, 5.02, 0.16, 0.24);
    // Eave fascia
    mesh(h, unitBox, frameMat, 0, 4.52, 1.84, 4.9, 0.13, 0.12);
    group.add(h);
  };

  // ---- Produce stall builder (rows close behind and beside the hero stall)
  const buildSideStall = (
    cat: MarketStallCategory,
    seed: number
  ): THREE.Group => {
    const rand = mulberry32(seed);
    const stall = new THREE.Group();

    // Counter body with plank front, slab top
    mesh(stall, unitBox, woodMat, 0, 0.41, 0, 2.0, 0.82, 0.78);
    for (let i = 0; i < 4; i++) {
      mesh(stall, unitBox, i % 2 === 0 ? lightWoodMat : woodMat, -0.72 + i * 0.48, 0.41, 0.4, 0.44, 0.72, 0.04);
    }
    mesh(stall, unitBox, darkWoodMat, 0, 0.83, 0.405, 2.02, 0.07, 0.05);
    mesh(stall, unitBox, lightWoodMat, 0, 0.855, 0.03, 2.14, 0.07, 0.88);

    // Four bamboo/wood posts, striped awning roof, scalloped-looking valance
    for (const [px, pz] of [
      [-0.94, -0.37],
      [0.94, -0.37],
      [-0.94, 0.36],
      [0.94, 0.36],
    ] as Array<[number, number]>) {
      const post = mesh(stall, postGeo, darkWoodMat, px, 1.12, pz);
      post.castShadow = false;
    }
    const roof = mesh(stall, unitBox, awningMats[cat], 0, 2.35, 0.04, 2.3, 0.07, 1.56);
    roof.rotation.x = 0.15;
    mesh(stall, unitBox, awningMats[cat], 0, 2.21, 0.76, 2.3, 0.2, 0.045);

    // Hanging category signboard under the front awning
    mesh(stall, unitBox, darkWoodMat, 0, 1.8, 0.64, 1.26, 0.42, 0.055);
    const sign = mesh(stall, signGeo, signMats[cat], 0, 1.8, 0.672);
    sign.castShadow = false;

    const topY = 0.895;
    if (cat === 'veg') {
      const crates = [-0.64, 0, 0.64];
      const vegPalette = ['#5fa83a', '#7abd4d', '#d94a37', '#6d3e8f', '#e08a2c'];
      crates.forEach((cx, ci) => {
        mesh(stall, unitBox, crateMat, cx, topY + 0.075, 0.08, 0.56, 0.15, 0.38);
        for (let i = 0; i < 5; i++) {
          const col = ci === 1 && i > 2 ? '#d94a37' : vegPalette[(ci + i) % vegPalette.length];
          const gx = cx + (rand() - 0.5) * 0.34;
          const gz = 0.08 + (rand() - 0.5) * 0.16;
          const isEggplant = col === '#6d3e8f';
          mesh(
            stall,
            unitSphere,
            produceMat(col),
            gx,
            topY + 0.18 + (i === 4 ? 0.045 : 0),
            gz,
            isEggplant ? 0.1 : 0.15 + rand() * 0.035,
            isEggplant ? 0.22 : 0.14 + rand() * 0.03,
            isEggplant ? 0.1 : 0.15 + rand() * 0.03
          );
        }
      });
    } else if (cat === 'fruit') {
      const fruitPalette = [
        ['#ffc21c', '#ffad2e', '#ffd44a'], // mangoes
        ['#f2cf43', '#f7dd62'], // bananas / pomelo
        ['#e2483b', '#ff7a45'], // apples / oranges
      ];
      [-0.66, 0, 0.66].forEach((cx, ci) => {
        const tray = mesh(stall, unitCylinder, trayMat, cx, topY + 0.035, 0.08, 0.42, 0.07, 0.42);
        tray.castShadow = false;
        const rim = mesh(stall, torusRim, crateEdgeMat, cx, topY + 0.07, 0.08, 0.44, 0.5, 0.44);
        rim.rotation.x = Math.PI / 2;
        const pal = fruitPalette[ci];
        for (let i = 0; i < 5; i++) {
          const col = pal[Math.floor(rand() * pal.length)];
          mesh(
            stall,
            unitSphere,
            produceMat(col),
            cx + (rand() - 0.5) * 0.28,
            topY + 0.115 + (i === 4 ? 0.055 : 0),
            0.08 + (rand() - 0.5) * 0.24,
            0.13 + rand() * 0.035,
            0.115 + rand() * 0.02,
            0.13 + rand() * 0.035
          );
        }
      });
    } else if (cat === 'fish') {
      const iceMat = produceMat('#dff3fb');
      const fishMats = [produceMat('#9fc1d6'), produceMat('#7ea9c4'), produceMat('#c3d7e2')];
      [-0.43, 0.43].forEach((cx, ti) => {
        const tray = mesh(stall, unitBox, metalMat, cx, topY + 0.045, 0.08, 0.76, 0.07, 0.42);
        tray.rotation.x = -0.14;
        mesh(stall, unitBox, iceMat, cx, topY + 0.085, 0.08, 0.68, 0.025, 0.35);
        for (let i = 0; i < 3; i++) {
          const fz = -0.07 + i * 0.075;
          const fx = cx - 0.16 + (ti === 0 ? 0.02 : 0.05) + rand() * 0.08;
          const body = mesh(
            stall,
            unitSphere,
            fishMats[(i + ti) % fishMats.length],
            fx,
            topY + 0.12,
            0.08 + fz,
            0.3,
            0.085,
            0.12
          );
          body.rotation.y = ti === 0 ? 0.12 : -0.1;
          const tail = mesh(stall, unitCone, fishMats[(i + ti) % fishMats.length], fx - 0.17, topY + 0.12, 0.08 + fz, 0.11, 0.1, 0.035);
          tail.rotation.z = Math.PI / 2;
        }
      });
    } else {
      // Rice stall: open sacks filled with white rice on the counter
      addRiceSack(stall, -0.45, topY, 0.08, 0.1, 0.95, true);
      addRiceSack(stall, 0.32, topY, 0.11, -0.2, 0.88, true);
      addRiceSack(stall, -0.07, topY, -0.12, 0.4, 1.02, false);
    }

    // Ground crates/baskets stacked beside the stall (kept at the outer edge)
    if (cat === 'rice') {
      addRiceSack(stall, -1.22, 0, 0.2, 0.3, 1.05, true);
      addRiceSack(stall, -1.44, 0, -0.16, -0.3, 1.0, false);
      addRiceSack(stall, -1.28, 0, 0.2, 0.7, 0.95, false).position.y = 0.47;
    } else if (cat === 'fish') {
      addCrate(stall, -1.18, 0.22, 0.14, 0.62, 0.44, 0.46, 0.2);
      addBasket(stall, 1.2, 0, 0.22, 0.22, 0.3, '#9fc1d6');
    } else {
      const col = cat === 'veg' ? '#5fa83a' : '#ffc21c';
      addCrate(stall, -1.2, 0.22, 0.1, 0.62, 0.44, 0.46, 0.15);
      addCrate(stall, -1.17, 0.6, 0.04, 0.56, 0.34, 0.4, -0.25);
      addBasket(stall, 1.18, 0, 0.18, 0.22, 0.32, col);
    }

    return stall;
  };

  const stallDefs: Array<[number, number, number, MarketStallCategory, number]> = [
    [-3.62, -7.9, 0.46, 'veg', 910],
    [3.62, -7.9, -0.46, 'fruit', 920],
    [-3.74, -11.9, 0.5, 'fish', 930],
    [3.74, -11.9, -0.5, 'rice', 940],
    [-3.86, -15.9, 0.48, 'fruit', 950],
    [3.86, -15.9, -0.48, 'veg', 960],
    [-3.98, -19.8, 0.46, 'rice', 970],
    [3.98, -19.8, -0.46, 'fish', 980],
  ];
  stallDefs.forEach(([sx, sz, ry, cat, seed]) => {
    const st = buildSideStall(cat, seed);
    st.position.set(sx, 0, sz);
    st.rotation.y = ry;
    group.add(st);
  });

  // ---- Loose market baskets and crate stacks framing the aisle edges
  addBasket(group, -2.95, 0, -6.55, 0.28, 0.36, '#ffad2e');
  addBasket(group, 2.95, 0, -9.4, 0.26, 0.34, '#5fa83a');
  addBasket(group, -3.02, 0, -13.6, 0.27, 0.35, '#ffc21c');
  addBasket(group, 3.02, 0, -17.5, 0.27, 0.35, '#d94a37');
  addCrate(group, -2.98, 0.22, -9.15, 0.62, 0.44, 0.46, 0.25);
  addCrate(group, -3.03, 0.61, -9.22, 0.55, 0.34, 0.4, -0.2);
  addCrate(group, 2.98, 0.22, -13.25, 0.62, 0.44, 0.46, -0.18);
  addCrate(group, 2.94, 0.22, -19.2, 0.62, 0.44, 0.46, 0.32);
  addRiceSack(group, 3.02, 0, -18.55, 0.25, 1.0, true);
  addRiceSack(group, 3.26, 0, -18.75, -0.35, 0.94, false);

  // ---- Market hall pavilion at the back with a marquee sign on its gable
  const HALL_Z = -24.9;
  const HALL_FRONT_Z = -21.4;
  const EAVE_Y = 4.6;
  const RIDGE_Y = 8.35;
  const HALL_HALF_W = 6.3;
  const hallLen = 7.0;
  const hallBodyMat = new THREE.MeshStandardMaterial({ color: '#f0e3c9', roughness: 0.92 });
  const hallInnerMat = new THREE.MeshStandardMaterial({ color: '#6f5c46', roughness: 0.96 });
  const hallRoofMat = new THREE.MeshStandardMaterial({
    map: createCorrugatedTexture('#4f8665', '#36624a', '#7fb08f'),
    roughness: 0.68,
    metalness: 0.18,
    side: THREE.DoubleSide,
  });
  // Raised concrete floor + steps
  mesh(group, unitBox, stoneMat, 0, 0.22, HALL_Z, 13.0, 0.44, hallLen + 1.0);
  mesh(group, unitBox, stoneMat, 0, 0.14, HALL_FRONT_Z + 0.75, 4.6, 0.28, 0.8);
  mesh(group, unitBox, stoneMat, 0, 0.07, HALL_FRONT_Z + 1.35, 5.2, 0.14, 0.55);
  // Shaded interior back wall with suggestion of inner stalls
  mesh(group, unitBox, hallInnerMat, 0, 2.5, HALL_Z - 2.7, 12.2, 4.4, 0.3);
  mesh(group, unitBox, new THREE.MeshStandardMaterial({ color: '#5a4735', roughness: 0.95 }), 0, 1.0, HALL_Z - 1.2, 11.4, 0.9, 0.5);
  // Structural columns along the open front
  for (const cx of [-6.0, -3.5, 3.5, 6.0]) {
    mesh(group, unitBox, hallBodyMat, cx, 2.42, HALL_FRONT_Z, 0.42, 4.35, 0.42);
    mesh(group, unitBox, stoneMat, cx, 0.52, HALL_FRONT_Z, 0.58, 0.5, 0.58);
  }
  // Front fascia beam across the opening
  mesh(group, unitBox, darkWoodMat, 0, EAVE_Y - 0.05, HALL_FRONT_Z + 0.04, 12.9, 0.3, 0.32);
  mesh(group, unitBox, hallBodyMat, 0, 4.35, HALL_FRONT_Z + 0.1, 12.6, 0.16, 0.12);

  // Front gable pediment (triangle) facing the camera
  const gableShape = new THREE.Shape();
  gableShape.moveTo(-HALL_HALF_W, EAVE_Y);
  gableShape.lineTo(HALL_HALF_W, EAVE_Y);
  gableShape.lineTo(0, RIDGE_Y);
  gableShape.closePath();
  const gableMesh = new THREE.Mesh(new THREE.ShapeGeometry(gableShape), hallBodyMat);
  gableMesh.position.set(0, 0, HALL_FRONT_Z + 0.02);
  gableMesh.receiveShadow = true;
  group.add(gableMesh);
  // Gable trim beams
  for (const side of [-1, 1] as const) {
    const trim = mesh(
      group,
      unitBox,
      darkWoodMat,
      0,
      0,
      HALL_FRONT_Z + 0.07,
      Math.hypot(HALL_HALF_W, RIDGE_Y - EAVE_Y) + 0.2,
      0.18,
      0.16
    );
    trim.position.set(side * (HALL_HALF_W / 2), (EAVE_Y + RIDGE_Y) / 2, HALL_FRONT_Z + 0.07);
    trim.rotation.z = -side * Math.atan2(RIDGE_Y - EAVE_Y, HALL_HALF_W);
  }
  // Pitched corrugated green roof (ridge runs front-to-back along the gable)
  {
    const slope = Math.hypot(HALL_HALF_W, RIDGE_Y - EAVE_Y);
    const angle = Math.atan2(RIDGE_Y - EAVE_Y, HALL_HALF_W);
    for (const side of [-1, 1] as const) {
      const panel = mesh(
        group,
        unitBox,
        hallRoofMat,
        side * (HALL_HALF_W / 2),
        (EAVE_Y + RIDGE_Y) / 2,
        HALL_Z,
        slope + 0.45,
        0.14,
        hallLen + 0.8
      );
      panel.rotation.z = -side * angle;
    }
    // Ridge cap
    mesh(group, unitBox, roofGreenMat, 0, RIDGE_Y + 0.02, HALL_Z, 0.28, 0.2, hallLen + 0.9);
  }

  // Marquee signboard: "PALENGKE NG BAYAN" (mounted proud of the gable, high
  // enough to clear the hero stall roof and the vendor's hat in staged shots).
  const hallSignY = 7.0;
  // Mount the marquee ahead of the roof overhang so the gable trim never
  // crosses the lettering; two timber beams tie it back to the pediment.
  const hallSignZ = HALL_FRONT_Z + 0.74;
  mesh(group, unitBox, darkWoodMat, 0, hallSignY, hallSignZ, 5.25, 1.16, 0.12);
  for (const sx of [-1.7, 1.7]) {
    mesh(group, unitBox, darkWoodMat, sx, hallSignY + 0.12, HALL_FRONT_Z + 0.37, 0.16, 0.2, 0.76);
  }
  const hallSignTex = createSignboardTexture(
    'PALENGKE NG BAYAN',
    '#1e5238',
    '#fff3cf',
    900,
    180,
    104
  );
  const hallSignMat = new THREE.MeshStandardMaterial({ map: hallSignTex, roughness: 0.7 });
  const hallSign = mesh(
    group,
    new THREE.PlaneGeometry(4.95, 0.96),
    hallSignMat,
    0,
    hallSignY,
    hallSignZ + 0.075
  );
  hallSign.castShadow = false;
  // Marquee bulbs around the sign frame
  const bulbGeo = new THREE.SphereGeometry(0.05, 8, 6);
  const bulbMat = new THREE.MeshStandardMaterial({
    color: '#fff1b8',
    emissive: '#ffcf5e',
    emissiveIntensity: 0.55,
    roughness: 0.4,
  });
  for (let i = 0; i < 11; i++) {
    const bx = -2.45 + (i / 10) * 4.9;
    mesh(group, bulbGeo, bulbMat, bx, hallSignY + 0.53, hallSignZ + 0.08, 1, 1, 1);
    mesh(group, bulbGeo, bulbMat, bx, hallSignY - 0.53, hallSignZ + 0.08, 1, 1, 1);
  }

  // ---- Flanking town houses (bahay-na-bato silhouettes) behind the stalls
  addTownHouse(-6.75, -17.9, 0.3, 1.06, '#e7d6b8', roofRedMat, '#e9d9bd');
  addTownHouse(6.75, -17.9, -0.3, 1.06, '#dcc8aa', roofGreenMat, '#e4d4ba');
  addTownHouse(-8.7, -25.2, 0.24, 1.22, '#e9d8ba', roofBrownMat, '#e5d0ae');
  addTownHouse(8.7, -25.2, -0.24, 1.22, '#decbb0', roofRedMat, '#e6d7bd');
  // Town plaza lampposts? (kept out: no extra point lights — market stays daylight)

  // ---- Overhead banderitas lines strung between bamboo poles over the aisle
  const buntingLines: Array<[number, number, number, number]> = [
    // z, midY, xSpan, count
    [-6.2, 3.62, 4.75, 13],
    [-10.6, 4.1, 4.75, 13],
    [-15.2, 4.57, 4.75, 13],
    [-19.4, 4.96, 4.75, 13],
  ];
  buntingLines.forEach(([bz, midY, span, count], lineIdx) => {
    const p0 = new THREE.Vector3(-span, midY + 0.52, bz);
    const p1 = new THREE.Vector3(0, midY, bz + 0.15);
    const p2 = new THREE.Vector3(span, midY + 0.52, bz);
    const curve = new THREE.CatmullRomCurve3([p0, p1, p2]);
    const stringMesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.022, 5, false), stringMat);
    group.add(stringMesh);
    for (let i = 1; i < count; i++) {
      const pt = curve.getPoint(i / count);
      const flag = new THREE.Mesh(flagGeo, flagMats[(i + lineIdx * 2) % flagMats.length]);
      flag.position.set(pt.x, pt.y - 0.16, pt.z);
      flag.rotation.z = Math.PI;
      flag.castShadow = false;
      group.add(flag);
    }
    for (const side of [-1, 1] as const) {
      const poleH = midY + 0.52 + 0.18;
      const pole = mesh(group, poleGeo, bambooMat, side * span, poleH / 2, bz, 1, poleH, 1);
      pole.castShadow = false;
    }
  });

  group.visible = false;
  return { group, stallFruits };
}

/** Rich dark tilled-soil texture for the dedicated farm-field environment. */
function createTilledSoilTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#46301f';
  ctx.fillRect(0, 0, 512, 512);
  const rand = mulberry32(2214);
  // Broad damp/dry patches
  for (let i = 0; i < 26; i++) {
    const px = rand() * 512;
    const py = rand() * 512;
    const rad = 26 + rand() * 70;
    const gr = ctx.createRadialGradient(px, py, 2, px, py, rad);
    const warm = rand() > 0.5;
    gr.addColorStop(0, warm ? 'rgba(96,66,42,0.28)' : 'rgba(34,23,14,0.32)');
    gr.addColorStop(1, 'rgba(60,40,24,0)');
    ctx.fillStyle = gr;
    ctx.fillRect(px - rad, py - rad, rad * 2, rad * 2);
  }
  // Fine tilled crumbs and root bits
  for (let i = 0; i < 1500; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const r = 1 + rand() * 3.6;
    ctx.fillStyle = rand() > 0.45 ? 'rgba(112,78,48,0.42)' : 'rgba(26,17,10,0.42)';
    ctx.beginPath();
    ctx.ellipse(x, y, r * (1 + rand() * 0.7), r, rand() * 3.14, 0, Math.PI * 2);
    ctx.fill();
  }
  // Faint inter-row harrow marks
  ctx.strokeStyle = 'rgba(24,15,9,0.22)';
  ctx.lineWidth = 2.5;
  for (let row = 0; row < 12; row++) {
    const y = row * 44 + 12;
    ctx.beginPath();
    ctx.moveTo(0, y);
    for (let x = 0; x <= 512; x += 32) {
      ctx.lineTo(x, y + Math.sin(x * 0.045 + row) * 5 + (rand() - 0.5) * 3);
    }
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(7, 10);
  tex.anisotropy = Math.min(8, maxAniso);
  return tex;
}

/** Three-leaf young crop sprout geometry (single instanced draw call for the field). */
function createCropSproutGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const leafCount = 3;
  for (let l = 0; l < leafCount; l++) {
    const ang = (l / leafCount) * Math.PI * 2 + 0.3;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    // Outward radial axis (dx, dz) with side perpendicular (-sin, cos)
    const dx = cos;
    const dz = sin;
    const px = -sin;
    const pz = cos;
    const base: [number, number, number] = [dx * 0.015, 0, dz * 0.015];
    const midC: [number, number, number] = [dx * 0.085, 0.11, dz * 0.085];
    const tip: [number, number, number] = [dx * 0.16, 0.215, dz * 0.16];
    const w = 0.052;
    const left: [number, number, number] = [midC[0] + px * w, 0.095, midC[2] + pz * w];
    const right: [number, number, number] = [midC[0] - px * w, 0.095, midC[2] - pz * w];
    positions.push(...base, ...left, ...tip);
    positions.push(...base, ...tip, ...right);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Dedicated tilled farm-field environment for planting/digging lines:
 * dark soil with furrowed ridges, young green crops, soil clods and a clear
 * central bed for Mang Cardo and his shovel work. The bahay kubo, trees and
 * distant carabao stay from the village set; the dirt road, fences, grass,
 * rice paddies and village critters are hidden while this group is active.
 */
function buildFarmFieldEnvironment(
  windUniforms: { uTime: { value: number } },
  maxAniso: number
): THREE.Group {
  const group = new THREE.Group();
  const rand = mulberry32(4321);

  // ---- Dark tilled soil base covering the whole foreground / midground
  const soilMat = new THREE.MeshStandardMaterial({
    map: createTilledSoilTexture(maxAniso),
    roughness: 0.98,
  });
  const soilPlane = new THREE.Mesh(new THREE.PlaneGeometry(46, 60), soilMat);
  soilPlane.rotation.x = -Math.PI / 2;
  soilPlane.position.set(0, 0.022, -18);
  soilPlane.receiveShadow = true;
  group.add(soilPlane);

  // ---- Furrow ridges running front-to-back on both sides of the flat bed
  const ridgeXs: number[] = [];
  for (const side of [-1, 1] as const) {
    for (let r = 1.52; r <= 10.9; r += 0.64) ridgeXs.push(side * r);
  }
  const ridgeGeo = new THREE.CylinderGeometry(0.175, 0.175, 1, 7, 1, false);
  const ridgeMats = [
    new THREE.MeshStandardMaterial({ color: '#5a3a22', roughness: 0.98 }),
    new THREE.MeshStandardMaterial({ color: '#4a2f1c', roughness: 0.98 }),
    new THREE.MeshStandardMaterial({ color: '#67452a', roughness: 0.97 }),
    new THREE.MeshStandardMaterial({ color: '#523520', roughness: 0.98 }),
  ];
  const RIDGE_LEN = 36;
  const RIDGE_CENTER_Z = -11.5; // spans z +6.5 .. -29.5
  ridgeXs.forEach((rx, idx) => {
    const ridge = new THREE.Mesh(ridgeGeo, ridgeMats[idx % ridgeMats.length]);
    ridge.rotation.x = Math.PI / 2;
    ridge.scale.set(1 + (idx % 3) * 0.05, RIDGE_LEN, 1);
    ridge.position.set(rx, 0.038, RIDGE_CENTER_Z - ((idx * 7) % 5) * 0.08);
    ridge.receiveShadow = true;
    ridge.castShadow = false;
    group.add(ridge);
  });

  // ---- Young crops along every ridge (instanced, gently swaying)
  const cropMax = 1900;
  const cropGeo = createCropSproutGeometry();
  const cropMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.86,
    side: THREE.DoubleSide,
  });
  cropMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uTime;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         #ifdef USE_INSTANCING
           float cropPh = instanceMatrix[3][0] * 0.7 + instanceMatrix[3][2] * 0.45;
           float cropBend = sin(uTime * 1.65 + cropPh) * 0.032 + sin(uTime * 2.5 + cropPh * 1.7) * 0.014;
           transformed.x += cropBend * smoothstep(0.02, 0.2, position.y);
           transformed.z += cropBend * 0.45 * smoothstep(0.02, 0.2, position.y);
         #endif`
      );
  };
  const crops = new THREE.InstancedMesh(cropGeo, cropMat, cropMax);
  crops.receiveShadow = true;
  crops.frustumCulled = false;
  const cropPalette = ['#4fa63a', '#62b947', '#78c64f', '#3f9434', '#6fc04d'];
  const dummy = new THREE.Object3D();
  const cropColor = new THREE.Color();
  let cropCount = 0;

  ridgeXs.forEach((rx, rIdx) => {
    // A few missing patches make the rows feel planted rather than stamped.
    const rowGapSeed = (rIdx * 37) % 11;
    const zStart = 4.35 + ((rIdx % 2) * 0.39);
    for (let z = zStart; z >= -27.5 && cropCount < cropMax; z -= 0.78) {
      if (((Math.round((zStart - z) * 10) + rowGapSeed) % 23) === 0) continue;
      const px = rx + (rand() - 0.5) * 0.11;
      const pz = z + (rand() - 0.5) * 0.26;
      // Keep the bahay kubo footprint and its doorstep clear of crops
      if (px > -7.6 && px < -1.7 && pz > -16.2 && pz < -8.4) continue;
      // Keep the central digging bed and immediate foreground corners open
      if (Math.abs(px) < 1.36) continue;
      const s = 0.82 + rand() * 0.62;
      const sy = 0.9 + rand() * 0.35;
      dummy.position.set(px, 0.155 + (rand() - 0.5) * 0.02, pz);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.set(s, s * sy, s);
      dummy.updateMatrix();
      crops.setMatrixAt(cropCount, dummy.matrix);
      cropColor.set(cropPalette[Math.floor(rand() * cropPalette.length)]);
      crops.setColorAt(cropCount, cropColor);
      cropCount++;
    }
  });
  crops.count = cropCount;
  crops.instanceMatrix.needsUpdate = true;
  if (crops.instanceColor) crops.instanceColor.needsUpdate = true;
  crops.computeBoundingSphere();
  group.add(crops);

  // ---- Loose soil clods / small clumps scattered over the flat bed & furrows
  const clodCount = 95;
  const clodGeo = new THREE.IcosahedronGeometry(0.055, 0);
  const clodMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.98 });
  const clods = new THREE.InstancedMesh(clodGeo, clodMat, clodCount);
  clods.receiveShadow = true;
  clods.frustumCulled = false;
  const clodPalette = ['#4c311d', '#5f3e25', '#3a2515', '#6a472b'];
  for (let i = 0; i < clodCount; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    let cx = side * (0.42 + rand() * 1.25);
    let cz = 3.4 - rand() * 23;
    // Do not clutter the exact footprint under the character or his dig spot
    if (Math.abs(cx) < 0.72 && cz > -3.4 && cz < 0.4) {
      cx = side * (0.78 + rand() * 0.5);
      cz -= 2.2;
    }
    const cs = 0.55 + rand() * 1.15;
    dummy.position.set(cx, 0.035 + cs * 0.035, cz);
    dummy.rotation.set(rand() * 3, rand() * 3, rand() * 3);
    dummy.scale.set(cs * (0.8 + rand() * 0.5), cs * 0.62, cs * (0.8 + rand() * 0.5));
    dummy.updateMatrix();
    clods.setMatrixAt(i, dummy.matrix);
    cropColor.set(clodPalette[Math.floor(rand() * clodPalette.length)]);
    clods.setColorAt(i, cropColor);
  }
  clods.instanceMatrix.needsUpdate = true;
  if (clods.instanceColor) clods.instanceColor.needsUpdate = true;
  clods.computeBoundingSphere();
  group.add(clods);

  group.visible = false;
  return group;
}

/**
 * Low-rise colorful cartoon street facades & lamps for city_street scenes.
 */
function buildCityEnvironment(): { group: THREE.Group; windowMats: THREE.MeshStandardMaterial[] } {
  const group = new THREE.Group();
  const windowMats: THREE.MeshStandardMaterial[] = [];
  const wallPalette = ['#e8c9a1', '#c7d8e8', '#e6b8a8', '#d4dec7'];

  const specs: Array<[number, number, number, number, number]> = [
    [-6.2, -13, 3.6, 5.4, 0],
    [6.4, -14.5, 3.8, 6.2, 1],
    [-6.5, -22, 4.2, 6.8, 2],
    [6.6, -23.5, 4.0, 5.8, 3],
  ];

  specs.forEach(([x, z, w, h, cIdx]) => {
    const bldg = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, 4.2),
      new THREE.MeshStandardMaterial({ color: wallPalette[cIdx], roughness: 0.85 })
    );
    body.position.set(0, h / 2, 0);
    body.castShadow = true;
    body.receiveShadow = true;
    bldg.add(body);

    const roof = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.35, 0.32, 4.5),
      new THREE.MeshStandardMaterial({ color: '#6f7c8c', roughness: 0.8 })
    );
    roof.position.set(0, h + 0.16, 0);
    bldg.add(roof);

    const winMat = new THREE.MeshStandardMaterial({
      color: '#5a738c',
      emissive: '#ffcf73',
      emissiveIntensity: 0.35,
      roughness: 0.4,
    });
    windowMats.push(winMat);
    for (let row = 0; row < 2; row++) {
      for (const wx of [-w * 0.25, w * 0.25]) {
        const win = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.78, 0.12), winMat);
        win.position.set(wx, 1.8 + row * 1.75, 2.12);
        bldg.add(win);
      }
    }

    bldg.position.set(x, 0, z);
    bldg.rotation.y = x < 0 ? 0.2 : -0.2;
    group.add(bldg);
  });

  // Warm streetlamps flanking path
  const poleMat = new THREE.MeshStandardMaterial({ color: '#434b54', roughness: 0.6 });
  for (const [lx, lz] of [
    [-2.75, -8.8],
    [2.75, -14.2],
  ]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 3.8, 8), poleMat);
    pole.position.set(lx, 1.9, lz);
    pole.castShadow = true;
    group.add(pole);
    const bulbMat = new THREE.MeshStandardMaterial({
      color: '#fff3c4',
      emissive: '#ffcf6e',
      emissiveIntensity: 0.9,
    });
    windowMats.push(bulbMat);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 10), bulbMat);
    bulb.position.set(lx, 3.9, lz);
    group.add(bulb);
  }

  group.visible = false;
  return { group, windowMats };
}

/**
 * Extra lush woodland trees for forest scenes.
 */
function buildForestEnvironment(): THREE.Group {
  const group = new THREE.Group();
  const spots: Array<[number, number, number]> = [
    [-4.8, -11.5, 1.15],
    [4.9, -12.2, 1.1],
    [-6.6, -18.0, 1.35],
    [6.5, -19.5, 1.28],
    [-4.6, -25.0, 1.25],
    [4.8, -26.5, 1.32],
    [-7.8, -32.0, 1.45],
    [8.2, -33.5, 1.4],
  ];
  spots.forEach(([x, z, sc], idx) => {
    const t = buildMangoTree(1700 + idx * 41, false);
    t.group.position.set(x, 0, z);
    t.group.scale.setScalar(sc);
    group.add(t.group);
  });
  group.visible = false;
  return group;
}

/**
 * Shimmering water plane + shoreline foam + wooden banca boat for coastal_beach / riverbank scenes.
 */
function buildWaterEnvironment(): {
  waterGroup: THREE.Group;
  waterMesh: THREE.Mesh;
  boatGroup: THREE.Group;
} {
  const waterGroup = new THREE.Group();
  const waterMat = new THREE.MeshStandardMaterial({
    color: '#349ed4',
    roughness: 0.24,
    metalness: 0.1,
    transparent: true,
    opacity: 0.9,
  });
  const waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(180, 120, 24, 16), waterMat);
  waterMesh.rotation.x = -Math.PI / 2;
  waterMesh.position.set(22, 0.06, -42);
  waterMesh.receiveShadow = true;
  waterGroup.add(waterMesh);

  // Soft white shoreline foam ribbon
  const foam = new THREE.Mesh(
    new THREE.PlaneGeometry(2.2, 120),
    new THREE.MeshBasicMaterial({ color: '#ebf8ff', transparent: true, opacity: 0.65 })
  );
  foam.rotation.x = -Math.PI / 2;
  foam.position.set(3.8, 0.08, -42);
  waterGroup.add(foam);
  waterGroup.visible = false;

  // Classic wooden banca boat with bamboo outriggers
  const boatGroup = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: '#9c6334', roughness: 0.84 });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#d4a359', roughness: 0.78 });
  const hull = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 2.2, 6, 10), hullMat);
  hull.rotation.x = Math.PI / 2;
  hull.scale.set(1.0, 0.65, 1.0);
  hull.position.set(0, 0.26, 0);
  hull.castShadow = true;
  boatGroup.add(hull);
  for (const sx of [-0.95, 0.95]) {
    const outrigger = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.5, 6), trimMat);
    outrigger.rotation.x = Math.PI / 2;
    outrigger.position.set(sx, 0.14, 0);
    boatGroup.add(outrigger);
  }
  for (const sz of [-0.65, 0.65]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.06, 0.08), trimMat);
    beam.position.set(0, 0.26, sz);
    boatGroup.add(beam);
  }
  boatGroup.position.set(4.8, 0.04, -14.5);
  boatGroup.rotation.y = -0.35;
  boatGroup.visible = false;

  return { waterGroup, waterMesh, boatGroup };
}

function buildCampfireProp(): {
  group: THREE.Group;
  flameOuter: THREE.Mesh;
  flameInner: THREE.Mesh;
  light: THREE.PointLight;
} {
  const group = new THREE.Group();
  const stoneMat = new THREE.MeshStandardMaterial({ color: '#7c7870', roughness: 0.92 });
  const logMat = new THREE.MeshStandardMaterial({ color: '#5c3c22', roughness: 0.95 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const st = new THREE.Mesh(new THREE.DodecahedronGeometry(0.16, 0), stoneMat);
    st.position.set(Math.cos(a) * 0.45, 0.09, Math.sin(a) * 0.45);
    group.add(st);
  }
  for (let i = 0; i < 3; i++) {
    const log = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.82, 6), logMat);
    log.position.set(0, 0.14, 0);
    log.rotation.z = Math.PI / 2;
    log.rotation.y = (i / 3) * Math.PI;
    group.add(log);
  }
  const flameOuter = new THREE.Mesh(
    new THREE.ConeGeometry(0.28, 0.72, 8),
    new THREE.MeshBasicMaterial({ color: '#ff7b24' })
  );
  flameOuter.position.set(0, 0.48, 0);
  group.add(flameOuter);
  const flameInner = new THREE.Mesh(
    new THREE.ConeGeometry(0.15, 0.44, 7),
    new THREE.MeshBasicMaterial({ color: '#ffe56b' })
  );
  flameInner.position.set(0, 0.4, 0);
  group.add(flameInner);
  // The light stays at the scene root (always visible to the renderer) so the
  // active light count never changes between environments; only intensity toggles.
  const light = new THREE.PointLight('#ff9a38', 0, 10, 1.5);
  light.position.set(2.55, 0.8, -6.4);
  group.position.set(2.55, 0, -6.4);
  group.visible = false;
  return { group, flameOuter, flameInner, light };
}

function buildWellProp(): THREE.Group {
  const group = new THREE.Group();
  const stoneMat = new THREE.MeshStandardMaterial({ color: '#9c968c', roughness: 0.9 });
  const woodMat = new THREE.MeshStandardMaterial({ color: '#8a5d32', roughness: 0.85 });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#cfa24a', roughness: 0.95 });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.82, 0.88, 0.88, 14), stoneMat);
  base.position.y = 0.44;
  base.castShadow = true;
  base.receiveShadow = true;
  group.add(base);

  const water = new THREE.Mesh(
    new THREE.CircleGeometry(0.68, 12),
    new THREE.MeshStandardMaterial({ color: '#2b7ba8', roughness: 0.25 })
  );
  water.rotation.x = -Math.PI / 2;
  water.position.y = 0.89;
  group.add(water);

  for (const px of [-0.72, 0.72]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.35, 8), woodMat);
    post.position.set(px, 1.52, 0);
    group.add(post);
  }
  const roof = new THREE.Mesh(new THREE.ConeGeometry(1.15, 0.7, 4), roofMat);
  roof.position.y = 2.4;
  roof.rotation.y = Math.PI / 4;
  roof.castShadow = true;
  group.add(roof);

  group.position.set(3.2, 0, -9.2);
  group.visible = false;
  return group;
}

function buildGoodsBasketProp(): {
  group: THREE.Group;
  items: Array<{ mesh: THREE.Mesh; baseY: number }>;
  itemMat: THREE.MeshStandardMaterial;
} {
  const group = new THREE.Group();
  const basketMat = new THREE.MeshStandardMaterial({ color: '#c88d4b', roughness: 0.85 });
  const rimMat = new THREE.MeshStandardMaterial({ color: '#9c6334', roughness: 0.82 });
  const insideMat = new THREE.MeshStandardMaterial({ color: '#4a2d14', roughness: 0.96 });
  const itemMat = new THREE.MeshStandardMaterial({
    color: '#ffa826',
    roughness: 0.42,
    metalness: 0.05,
  });

  // Grounded woven bamboo basket (kaing) on a low wooden crate beside the path
  const crate = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.34, 0.72), rimMat);
  crate.position.set(0, 0.17, 0);
  crate.castShadow = true;
  crate.receiveShadow = true;
  group.add(crate);

  const basketBody = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.33, 0.56, 14), basketMat);
  basketBody.position.set(0, 0.62, 0);
  basketBody.castShadow = true;
  basketBody.receiveShadow = true;
  group.add(basketBody);

  const basketRim = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.045, 8, 18), rimMat);
  basketRim.rotation.x = Math.PI / 2;
  basketRim.position.set(0, 0.9, 0);
  basketRim.castShadow = true;
  group.add(basketRim);

  const darkBottom = new THREE.Mesh(new THREE.CircleGeometry(0.43, 14), insideMat);
  darkBottom.rotation.x = -Math.PI / 2;
  darkBottom.position.set(0, 0.87, 0);
  group.add(darkBottom);

  const itemPositions: Array<[number, number, number, number]> = [
    [-0.18, 0.94, 0.08, 0.25],
    [0.18, 0.94, 0.06, -0.35],
    [0.0, 0.94, -0.18, 0.15],
    [-0.22, 0.98, -0.14, -0.2],
    [0.2, 0.98, -0.12, 0.3],
    [0.02, 0.98, 0.18, -0.1],
    [-0.1, 1.09, -0.02, 0.4],
    [0.12, 1.11, 0.02, -0.25],
  ];
  const itemGeo = new THREE.SphereGeometry(0.145, 10, 10);
  itemGeo.scale(1.18, 0.86, 0.92);

  const items: Array<{ mesh: THREE.Mesh; baseY: number }> = [];
  for (const [ix, iy, iz, rot] of itemPositions) {
    const mesh = new THREE.Mesh(itemGeo, itemMat);
    mesh.position.set(ix, iy, iz);
    mesh.rotation.y = rot;
    mesh.castShadow = true;
    group.add(mesh);
    items.push({ mesh, baseY: iy });
  }

  group.position.set(1.75, 0, -4.1);
  group.rotation.y = -0.35;
  group.visible = false;
  return { group, items, itemMat };
}

function buildTreasureChestProp(): {
  group: THREE.Group;
  lidPivot: THREE.Group;
  coinsGroup: THREE.Group;
} {
  const group = new THREE.Group();
  const woodMat = new THREE.MeshStandardMaterial({ color: '#7c4c24', roughness: 0.78 });
  const goldMat = new THREE.MeshStandardMaterial({
    color: '#f2bd33',
    metalness: 0.45,
    roughness: 0.35,
    emissive: '#94670c',
    emissiveIntensity: 0.25,
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.56, 0.62), woodMat);
  body.position.y = 0.28;
  body.castShadow = true;
  group.add(body);

  // Rear-hinged lid pivot so chest opens smoothly
  const lidPivot = new THREE.Group();
  lidPivot.position.set(0, 0.56, -0.31);
  const lid = new THREE.Mesh(
    new THREE.CylinderGeometry(0.31, 0.31, 0.96, 10, 1, false, 0, Math.PI),
    woodMat
  );
  lid.rotation.z = Math.PI / 2;
  lid.position.set(0, 0, 0.31);
  lid.castShadow = true;
  lidPivot.add(lid);
  const clasp = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.16, 0.08), goldMat);
  clasp.position.set(0, 0.02, 0.62);
  lidPivot.add(clasp);
  group.add(lidPivot);

  // Inside gold pile & spilled coins scaled by chestCoinsFill
  const coinsGroup = new THREE.Group();
  const goldPile = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.18, 0.46), goldMat);
  goldPile.position.set(0, 0.52, 0);
  coinsGroup.add(goldPile);
  for (let i = 0; i < 6; i++) {
    const coin = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.03, 10), goldMat);
    coin.position.set(
      i < 4 ? 0.52 + (i % 2) * 0.16 : -0.2 + (i - 4) * 0.35,
      i < 4 ? 0.02 : 0.63,
      i < 4 ? -0.15 + Math.floor(i / 2) * 0.2 : 0
    );
    coinsGroup.add(coin);
  }
  group.add(coinsGroup);

  group.position.set(2.15, 0, -5.4);
  group.rotation.y = -0.5;
  group.visible = false;
  return { group, lidPivot, coinsGroup };
}

function buildFlowersProp(): THREE.Group {
  const group = new THREE.Group();
  const rand = mulberry32(4404);
  const colors = ['#f56b89', '#ffd447', '#ffffff', '#f79c3e'];
  const stemMat = new THREE.MeshStandardMaterial({ color: '#459e39', roughness: 0.85 });
  for (let i = 0; i < 20; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * (2.0 + rand() * 1.1);
    const z = -2.2 - rand() * 14;
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 0.34, 5), stemMat);
    stem.position.set(x, 0.17, z);
    group.add(stem);
    const petal = new THREE.Mesh(
      new THREE.SphereGeometry(0.1 + rand() * 0.05, 7, 7),
      new THREE.MeshBasicMaterial({ color: colors[i % colors.length] })
    );
    petal.position.set(x, 0.35, z);
    group.add(petal);
  }
  group.visible = false;
  return group;
}

function buildLanternPostProp(): {
  group: THREE.Group;
  bulbMat: THREE.MeshBasicMaterial;
  light: THREE.PointLight;
} {
  const group = new THREE.Group();
  const postMat = new THREE.MeshStandardMaterial({ color: '#8f6234', roughness: 0.86 });
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 2.35, 8), postMat);
  post.position.y = 1.17;
  group.add(post);
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.07, 0.07), postMat);
  arm.position.set(0.28, 2.24, 0);
  group.add(arm);
  const bulbMat = new THREE.MeshBasicMaterial({ color: '#ffe38a' });
  const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 10), bulbMat);
  lantern.position.set(0.55, 1.98, 0);
  group.add(lantern);
  // Light is parented to the scene root instead of this toggleable group so the
  // renderer's light count stays constant across environments (no shader recompiles).
  const light = new THREE.PointLight('#ffbe59', 0, 12, 1.4);
  light.position.set(-2.5 + 0.55, 1.98, -6.2);
  group.position.set(-2.5, 0, -6.2);
  group.visible = false;
  return { group, bulbMat, light };
}

/** Soft radial glow used for the sun / moon sprite and star points. */
function createRadialGlowTexture(
  stops: Array<[number, string]>,
  size = 256
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [offset, color] of stops) g.addColorStop(offset, color);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Tall swaying bamboo grove tuft for the village backdrop. */
function buildBambooClump(seed: number): THREE.Group {
  const rand = mulberry32(seed);
  const group = new THREE.Group();
  const culmMat = new THREE.MeshStandardMaterial({ color: '#79aa4c', roughness: 0.72 });
  const nodeMat = new THREE.MeshStandardMaterial({ color: '#9bc268', roughness: 0.76 });
  const leafMat = new THREE.MeshStandardMaterial({ color: '#47a144', roughness: 0.8 });
  const leafDarkMat = new THREE.MeshStandardMaterial({ color: '#358a3c', roughness: 0.82 });

  const leafGeo = new THREE.SphereGeometry(0.42, 7, 5);
  const ringGeo = new THREE.TorusGeometry(0.09, 0.018, 5, 8);

  for (let i = 0; i < 5; i++) {
    const h = 4.2 + rand() * 2.3;
    const r = 0.07 + rand() * 0.032;
    const ox = (rand() - 0.5) * 1.5;
    const oz = (rand() - 0.5) * 1.2;
    const leanX = (rand() - 0.5) * 0.55;
    const leanZ = (rand() - 0.5) * 0.35;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(ox, 0, oz),
      new THREE.Vector3(ox + leanX * 0.35, h * 0.5, oz + leanZ * 0.35),
      new THREE.Vector3(ox + leanX, h, oz + leanZ),
    ]);
    const culm = new THREE.Mesh(new THREE.TubeGeometry(curve, 8, r, 6, false), culmMat);
    group.add(culm);

    for (const k of [0.35, 0.64]) {
      const ring = new THREE.Mesh(ringGeo, nodeMat);
      ring.position.copy(curve.getPoint(k));
      ring.scale.setScalar(r / 0.09);
      ring.rotation.x = Math.PI / 2;
      group.add(ring);
    }

    const topP = curve.getPoint(0.8);
    for (let l = 0; l < 3; l++) {
      const leaf = new THREE.Mesh(leafGeo, (i + l) % 2 === 0 ? leafMat : leafDarkMat);
      leaf.position.set(
        topP.x + (rand() - 0.5) * 1.15,
        topP.y + 0.15 + rand() * 0.65,
        topP.z + (rand() - 0.5) * 0.85
      );
      leaf.scale.set(1.2 + rand() * 0.55, 0.36 + rand() * 0.16, 0.92 + rand() * 0.35);
      leaf.rotation.z = (rand() - 0.5) * 0.7;
      leaf.rotation.y = rand() * Math.PI;
      group.add(leaf);
    }
  }
  return group;
}

/** Lightweight distant nipa hut silhouette for depth along the valley. */
function buildMiniHut(
  thatchMat: THREE.Material,
  wallMat: THREE.Material,
  postMat: THREE.Material
): THREE.Group {
  const g = new THREE.Group();
  const postGeo = new THREE.BoxGeometry(0.16, 1.1, 0.16);
  for (const [px, pz] of [
    [-1, -0.8],
    [1, -0.8],
    [-1, 0.8],
    [1, 0.8],
  ]) {
    const p = new THREE.Mesh(postGeo, postMat);
    p.position.set(px, 0.55, pz);
    g.add(p);
  }
  const deck = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.16, 2.15), postMat);
  deck.position.y = 1.06;
  g.add(deck);
  const walls = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.25, 1.7), wallMat);
  walls.position.y = 1.68;
  g.add(walls);
  const roof = new THREE.Mesh(new THREE.ConeGeometry(2.6, 1.8, 4), thatchMat);
  roof.position.y = 3.12;
  roof.rotation.y = Math.PI / 4;
  g.add(roof);
  const roofTrim = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.16, 2.7), thatchMat);
  roofTrim.position.y = 2.34;
  g.add(roofTrim);
  const door = new THREE.Mesh(
    new THREE.BoxGeometry(0.46, 0.86, 0.06),
    new THREE.MeshStandardMaterial({ color: '#4a2f19', roughness: 0.9 })
  );
  door.position.set(-0.28, 1.62, 0.87);
  g.add(door);
  const win = new THREE.Mesh(
    new THREE.BoxGeometry(0.5, 0.42, 0.06),
    new THREE.MeshStandardMaterial({
      color: '#5a3c22',
      emissive: '#ffb954',
      emissiveIntensity: 1.15,
      roughness: 0.5,
    })
  );
  win.position.set(0.52, 1.8, 0.87);
  g.add(win);
  g.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = false;
      o.receiveShadow = true;
    }
  });
  return g;
}

/** Rounded golden haystack with a little conical cap. */
function buildHaystack(seed: number): THREE.Group {
  const rand = mulberry32(seed);
  const g = new THREE.Group();
  const matA = new THREE.MeshStandardMaterial({ color: '#ddb65c', roughness: 0.95 });
  const matB = new THREE.MeshStandardMaterial({ color: '#c4973e', roughness: 0.95 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 1.04, 0.95, 12), matA);
  base.position.y = 0.48;
  const mid = new THREE.Mesh(new THREE.SphereGeometry(0.98, 12, 10), matA);
  mid.scale.set(1.0, 0.82, 1.0);
  mid.position.y = 1.12;
  const top = new THREE.Mesh(new THREE.ConeGeometry(0.8, 0.86, 12), matB);
  top.position.y = 1.92;
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), matB);
  cap.position.set(0.05, 2.36, 0.04);
  g.add(base, mid, top, cap);
  // A few straw wisps poking out
  const wispGeo = new THREE.ConeGeometry(0.07, 0.42, 5);
  for (let i = 0; i < 5; i++) {
    const wisp = new THREE.Mesh(wispGeo, matB);
    const a = rand() * Math.PI * 2;
    wisp.position.set(Math.cos(a) * 0.86, 0.5 + rand() * 0.5, Math.sin(a) * 0.86);
    wisp.rotation.z = Math.cos(a) * 1.05;
    wisp.rotation.x = -Math.sin(a) * 1.05;
    g.add(wisp);
  }
  return g;
}

/** Weathered roadside boulders and terracotta palayok pots for lived-in village detail. */
function buildRoadsideDecor(): THREE.Group {
  const g = new THREE.Group();
  const rockMats = [
    new THREE.MeshStandardMaterial({ color: '#9a968b', roughness: 0.95, flatShading: true }),
    new THREE.MeshStandardMaterial({ color: '#857f76', roughness: 0.96, flatShading: true }),
    new THREE.MeshStandardMaterial({ color: '#a8a294', roughness: 0.94, flatShading: true }),
  ];
  const rockGeo = new THREE.DodecahedronGeometry(1, 1);
  const rockDefs: Array<[number, number, number, number, number, number, number]> = [
    // x, z, scale, sx, sy, sz, rotY
    [-3.15, -6.4, 0.72, 0.95, 0.62, 0.8, 0.4],
    [3.05, -13.4, 0.78, 1.0, 0.6, 0.85, 1.3],
    [-3.35, -27.6, 0.95, 1.05, 0.64, 0.9, 2.1],
    [3.25, -33.2, 0.85, 0.95, 0.62, 0.85, 0.9],
    [-3.0, -18.8, 0.58, 1.0, 0.58, 0.8, 2.7],
  ];
  rockDefs.forEach(([x, z, s, sx, sy, sz, ry], i) => {
    const rock = new THREE.Mesh(rockGeo, rockMats[i % rockMats.length]);
    rock.position.set(x, s * sy * 0.62, z);
    rock.scale.set(s * sx, s * sy, s * sz);
    rock.rotation.set(0.15 * i, ry, 0.1 * i);
    rock.castShadow = false;
    rock.receiveShadow = true;
    g.add(rock);
  });

  // Terracotta palayok / banga pots (hollow lathe profiles with a rolled lip)
  const potMat = new THREE.MeshStandardMaterial({ color: '#b96a3d', roughness: 0.88 });
  const potDarkMat = new THREE.MeshStandardMaterial({ color: '#9a5430', roughness: 0.9 });
  const potProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.24, 0.0),
    new THREE.Vector2(0.36, 0.1),
    new THREE.Vector2(0.44, 0.28),
    new THREE.Vector2(0.45, 0.44),
    new THREE.Vector2(0.38, 0.56),
    new THREE.Vector2(0.29, 0.6),
    new THREE.Vector2(0.33, 0.68),
    new THREE.Vector2(0.35, 0.72),
    new THREE.Vector2(0.29, 0.72),
    new THREE.Vector2(0.27, 0.64),
    new THREE.Vector2(0.0, 0.62),
  ];
  const potGeo = new THREE.LatheGeometry(potProfile, 20);
  const potRimGeo = new THREE.TorusGeometry(0.305, 0.032, 8, 22);
  const potDefs: Array<[number, number, number, number]> = [
    // x, z, scale, rotY
    [-3.1, -17.2, 0.95, 0.3],
    [-3.38, -17.68, 0.62, 1.4],
    [3.12, -16.4, 0.9, 0.8],
    [3.42, -16.9, 0.6, 2.2],
    [-3.0, -22.4, 0.75, 1.0],
    // Pair of pots on the lane's grassy verge, just inside the fence line
    [-1.9, -15.1, 0.82, 0.5],
    [-1.68, -15.62, 0.56, 1.7],
    [1.92, -15.55, 0.78, 2.4],
  ];
  potDefs.forEach(([x, z, s, ry], i) => {
    const pot = new THREE.Group();
    const body = new THREE.Mesh(potGeo, i % 2 === 0 ? potMat : potDarkMat);
    body.castShadow = false;
    body.receiveShadow = true;
    const rim = new THREE.Mesh(potRimGeo, potDarkMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.712;
    pot.add(body, rim);
    pot.position.set(x, 0, z);
    pot.scale.setScalar(s);
    pot.rotation.y = ry;
    g.add(pot);
  });
  return g;
}

/** Instanced hazy treeline tucked against the hills for layered horizon depth. */
function buildDistantTreeline(): THREE.InstancedMesh {
  const count = 58;
  const geo = new THREE.SphereGeometry(1, 12, 9);
  const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1.0 });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  const rand = mulberry32(90210);
  const palette = ['#2f7a3a', '#3b8a3e', '#2b6e3c', '#4a9646', '#38907a', '#337f5a'];
  for (let i = 0; i < count; i++) {
    const t = count > 1 ? i / (count - 1) : 0;
    const x = -46 + t * 92 + (rand() - 0.5) * 3.4;
    const z = -53 - rand() * 13;
    const s = 2.1 + rand() * 2.0;
    const sy = s * (0.95 + rand() * 0.4);
    dummy.position.set(x, sy * 0.8, z);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(s * 1.18, sy, s);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    col.set(palette[Math.floor(rand() * palette.length)]);
    col.offsetHSL(0, 0, (rand() - 0.5) * 0.06);
    mesh.setColorAt(i, col);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  return mesh;
}

/** Tiny pecking hen for village ground life. */
function buildChicken(variant: number): { group: THREE.Group; head: THREE.Group } {
  const g = new THREE.Group();
  const featherMat = new THREE.MeshStandardMaterial({
    color: variant === 0 ? '#f6efe2' : '#d59655',
    roughness: 0.86,
  });
  const beakMat = new THREE.MeshStandardMaterial({ color: '#e7a13a', roughness: 0.6 });
  const combMat = new THREE.MeshStandardMaterial({ color: '#d5453b', roughness: 0.7 });

  const body = new THREE.Mesh(new THREE.SphereGeometry(0.23, 12, 10), featherMat);
  body.scale.set(1.12, 0.95, 0.92);
  body.position.y = 0.36;
  g.add(body);

  // Fanned tail feathers for a fuller, more readable hen silhouette
  const tailGeo = new THREE.ConeGeometry(0.12, 0.3, 6);
  for (const [ty, trot, tsc] of [
    [0.5, -0.95, 1.0],
    [0.55, -0.6, 0.82],
    [0.53, -1.28, 0.74],
  ] as Array<[number, number, number]>) {
    const tail = new THREE.Mesh(tailGeo, featherMat);
    tail.position.set(0, ty, -0.25);
    tail.rotation.x = trot;
    tail.scale.setScalar(tsc);
    g.add(tail);
  }

  const wingGeo = new THREE.SphereGeometry(0.13, 8, 6);
  for (const sx of [-0.2, 0.2]) {
    const wing = new THREE.Mesh(wingGeo, featherMat);
    wing.scale.set(0.4, 0.85, 1.05);
    wing.position.set(sx, 0.37, -0.02);
    g.add(wing);
  }

  const legMat = new THREE.MeshStandardMaterial({ color: '#df9a32', roughness: 0.7 });
  for (const sx of [-0.08, 0.08]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.22, 5), legMat);
    leg.position.set(sx, 0.11, 0);
    g.add(leg);
  }

  const head = new THREE.Group();
  head.position.set(0, 0.52, 0.16);
  const hMesh = new THREE.Mesh(new THREE.SphereGeometry(0.125, 10, 8), featherMat);
  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.12, 6), beakMat);
  beak.rotation.x = Math.PI / 2;
  beak.position.set(0, -0.012, 0.14);
  const comb = new THREE.Mesh(new THREE.SphereGeometry(0.052, 8, 6), combMat);
  comb.scale.set(1, 0.85, 1.25);
  comb.position.set(0, 0.118, 0.01);
  const wattle = new THREE.Mesh(new THREE.SphereGeometry(0.032, 6, 5), combMat);
  wattle.position.set(0, -0.07, 0.115);
  head.add(hMesh, beak, comb, wattle);
  const henEyeMat = new THREE.MeshStandardMaterial({ color: '#1a1310', roughness: 0.4 });
  for (const sx of [-0.072, 0.072]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.019, 7, 5), henEyeMat);
    eye.position.set(sx, 0.022, 0.104);
    head.add(eye);
  }
  g.add(head);

  return { group: g, head };
}

/** Plump white duck for the paddy-side family. */
function buildDuck(): { group: THREE.Group; head: THREE.Group } {
  const g = new THREE.Group();
  const featherMat = new THREE.MeshStandardMaterial({ color: '#fbf7ea', roughness: 0.85 });
  const wingMat = new THREE.MeshStandardMaterial({ color: '#ece3cf', roughness: 0.86 });
  const billMat = new THREE.MeshStandardMaterial({ color: '#f2a02c', roughness: 0.6 });

  const body = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), featherMat);
  body.scale.set(1.15, 0.9, 1.28);
  body.position.y = 0.27;
  g.add(body);
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.26, 6), featherMat);
  tail.position.set(0, 0.36, -0.3);
  tail.rotation.x = -1.15;
  g.add(tail);
  for (const sx of [-0.19, 0.19]) {
    const wing = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), wingMat);
    wing.scale.set(0.38, 0.8, 1.08);
    wing.position.set(sx, 0.29, -0.05);
    g.add(wing);
  }
  // Little webbed orange feet peeking out under the body
  for (const sx of [-0.1, 0.1]) {
    const foot = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), billMat);
    foot.scale.set(0.95, 0.26, 1.35);
    foot.position.set(sx, 0.036, 0.07);
    g.add(foot);
  }

  const head = new THREE.Group();
  head.position.set(0, 0.47, 0.22);
  const hMesh = new THREE.Mesh(new THREE.SphereGeometry(0.125, 10, 8), featherMat);
  hMesh.scale.set(1, 1.08, 1);
  const bill = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.05, 0.15), billMat);
  bill.position.set(0, -0.025, 0.15);
  const eyeGeo = new THREE.SphereGeometry(0.018, 6, 5);
  const eyeMat = new THREE.MeshStandardMaterial({ color: '#1c1612', roughness: 0.4 });
  for (const sx of [-0.075, 0.075]) {
    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.position.set(sx, 0.03, 0.1);
    head.add(eye);
  }
  head.add(hMesh, bill);
  g.add(head);

  return { group: g, head };
}

/** Fluttering butterfly with two hinged wings. */
function buildButterfly(
  color: string
): { group: THREE.Group; left: THREE.Group; right: THREE.Group } {
  const g = new THREE.Group();
  const wingMat = new THREE.MeshBasicMaterial({
    color,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.96,
  });
  const wingGeo = new THREE.CircleGeometry(0.12, 10);

  const left = new THREE.Group();
  const lw = new THREE.Mesh(wingGeo, wingMat);
  lw.scale.set(0.7, 1.05, 1);
  lw.position.x = -0.08;
  left.add(lw);

  const right = new THREE.Group();
  const rw = new THREE.Mesh(wingGeo, wingMat);
  rw.scale.set(0.7, 1.05, 1);
  rw.position.x = 0.08;
  right.add(rw);

  const body = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.018, 0.1, 4, 6),
    new THREE.MeshBasicMaterial({ color: '#3a2c22' })
  );
  body.rotation.x = Math.PI / 2;
  g.add(left, right, body);
  return { group: g, left, right };
}

// ---------------------------------------------------------------- walk-home village

interface WalkHouseSpec {
  kind: 'kubo' | 'cottage' | 'stone';
  width: number;
  depth: number;
  wallH: number;
  wallColor: string;
  roof: 'thatch' | 'corrugated' | 'terracotta' | 'hip';
  windowCount: 1 | 2;
  seed: number;
}

interface WalkHomeEnvironment {
  group: THREE.Group;
  windowMats: THREE.MeshStandardMaterial[];
  windowGlowMat: THREE.SpriteMaterial;
  lampBulbMat: THREE.MeshStandardMaterial;
  lampGlowMat: THREE.SpriteMaterial;
}

/** Template for village houses along the walk-home road (front faces local +Z). */
function buildWalkHouse(
  spec: WalkHouseSpec,
  mats: {
    thatch: THREE.MeshStandardMaterial;
    sawali: THREE.MeshStandardMaterial;
    darkWood: THREE.MeshStandardMaterial;
    bamboo: THREE.MeshStandardMaterial;
    corrugatedByColor: Map<string, THREE.MeshStandardMaterial>;
    terracotta: THREE.MeshStandardMaterial;
  },
  windowMats: THREE.MeshStandardMaterial[],
  windowGlowMat: THREE.SpriteMaterial
): THREE.Group {
  const g = new THREE.Group();
  const rand = mulberry32(spec.seed);
  const w = spec.width;
  const d = spec.depth;
  const wallH = spec.wallH;
  const isKubo = spec.kind === 'kubo';
  const stiltH = isKubo ? 0.72 : 0;
  const floorY = isKubo ? stiltH + 0.14 : 0.22;
  const porch = isKubo ? 0.95 : 0.32;
  const floorMat = new THREE.MeshStandardMaterial({ color: '#8d8578', roughness: 0.94 });
  const trimMat = mats.darkWood;
  const wallMat = isKubo
    ? mats.sawali
    : new THREE.MeshStandardMaterial({ color: spec.wallColor, roughness: 0.9 });
  const addMesh = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number
  ) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.receiveShadow = true;
    g.add(m);
    return m;
  };

  // Foundation / raised kubo deck
  if (isKubo) {
    const stiltGeo = new THREE.CylinderGeometry(0.095, 0.11, stiltH, 8);
    const sz = d / 2 + porch * 0.45;
    for (const sx of [-w / 2 + 0.22, w / 2 - 0.22]) {
      for (const zz of [d / 2 + porch - 0.2, -d / 2 + 0.25]) {
        addMesh(stiltGeo, trimMat, sx, stiltH / 2, zz);
      }
    }
    addMesh(
      new THREE.BoxGeometry(w + 0.55, 0.16, d + porch + 0.3),
      mats.bamboo,
      0,
      stiltH - 0.06,
      porch / 2 + 0.02
    );
    addMesh(new THREE.BoxGeometry(w + 0.1, 0.12, 0.12), trimMat, 0, stiltH - 0.06, zzFrontDeck(d, porch));
    // Simple wooden steps up to the porch
    addMesh(new THREE.BoxGeometry(0.78, 0.11, 0.26), trimMat, 0, 0.5, d / 2 + porch + 0.3);
    addMesh(new THREE.BoxGeometry(0.9, 0.11, 0.28), trimMat, 0, 0.24, d / 2 + porch + 0.52);
  } else {
    addMesh(new THREE.BoxGeometry(w + 0.16, 0.3, d + 0.16), floorMat, 0, 0.15, 0);
    addMesh(new THREE.BoxGeometry(1.05, 0.14, 0.46), floorMat, 0, 0.07, d / 2 + 0.28);
  }

  // Walls
  addMesh(new THREE.BoxGeometry(w, wallH, d), wallMat, 0, floorY + wallH / 2, 0);
  // Corner posts
  const postGeo = new THREE.BoxGeometry(0.13, wallH + 0.08, 0.13);
  for (const sx of [-w / 2, w / 2]) {
    for (const sz of [-d / 2, d / 2]) {
      addMesh(postGeo, trimMat, sx, floorY + wallH / 2, sz);
    }
  }

  const roofBaseY = floorY + wallH;
  const rise = spec.roof === 'hip' ? 1.0 : spec.roof === 'thatch' ? 1.16 : 0.92;
  const roofCenterZ = isKubo ? porch * 0.42 : 0.06;
  if (spec.roof === 'hip') {
    const cone = new THREE.ConeGeometry(1, rise, 4);
    const roofMat = new THREE.MeshStandardMaterial({
      color: spec.roof === 'hip' ? '#b8613f' : spec.wallColor,
      roughness: 0.9,
    });
    const roof = addMesh(cone, roofMat, 0, roofBaseY + rise / 2 + 0.04, roofCenterZ);
    roof.rotation.y = Math.PI / 4;
    roof.scale.set((w / 2 + 0.56) / 0.7071, 1, (d / 2 + 0.56) / 0.7071);
  } else {
    const halfSpan = (isKubo ? d / 2 + porch * 0.45 : d / 2) + 0.52;
    const roofMat =
      spec.roof === 'thatch'
        ? mats.thatch
        : spec.roof === 'terracotta'
          ? mats.terracotta
          : (() => {
              const key = spec.wallColor + '|roof';
              let m = mats.corrugatedByColor.get(key);
              if (!m) {
                m = new THREE.MeshStandardMaterial({
                  color: spec.roof === 'corrugated' ? houseRoofColor(spec.seed) : spec.wallColor,
                  roughness: 0.72,
                  metalness: spec.roof === 'corrugated' ? 0.18 : 0.02,
                });
                mats.corrugatedByColor.set(key, m);
              }
              return m;
            })();
    const thick = spec.roof === 'thatch' ? 0.27 : 0.15;
    const angle = Math.atan2(rise, halfSpan);
    const slopeLen = Math.hypot(halfSpan, rise) + 0.3;
    const slopeGeo = new THREE.BoxGeometry(w + 0.95, thick, slopeLen);
    const front = addMesh(slopeGeo, roofMat, 0, roofBaseY + rise / 2 + 0.04, roofCenterZ + halfSpan / 2);
    front.rotation.x = angle;
    const back = addMesh(slopeGeo, roofMat, 0, roofBaseY + rise / 2 + 0.04, roofCenterZ - halfSpan / 2);
    back.rotation.x = -angle;
    const ridge = addMesh(
      new THREE.CylinderGeometry(0.12, 0.12, w + 1.05, 8),
      spec.roof === 'thatch' ? mats.bamboo : roofMat,
      0,
      roofBaseY + rise + 0.07,
      roofCenterZ
    );
    ridge.rotation.z = Math.PI / 2;
    // Triangular gable ends
    const shape = new THREE.Shape();
    shape.moveTo(-d / 2, 0);
    shape.lineTo(d / 2, 0);
    shape.lineTo(0, rise);
    shape.closePath();
    const gableGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.1, bevelEnabled: false });
    for (const sx of [-1, 1]) {
      const gable = addMesh(gableGeo, wallMat, sx * (w / 2) + sx * 0.05, roofBaseY, 0);
      gable.rotation.y = Math.PI / 2;
    }
  }

  // Door + frame
  const doorW = 0.8;
  const doorH = Math.min(1.72, wallH - 0.36);
  const doorX = spec.windowCount === 2 ? 0 : -w * 0.24;
  const doorMat = new THREE.MeshStandardMaterial({
    color: isKubo ? '#5a3a20' : houseDoorColor(spec.seed),
    roughness: 0.86,
  });
  addMesh(new THREE.BoxGeometry(doorW + 0.16, doorH + 0.14, 0.07), trimMat, doorX, floorY + doorH / 2 + 0.01, d / 2 + 0.03);
  addMesh(new THREE.BoxGeometry(doorW, doorH, 0.1), doorMat, doorX, floorY + doorH / 2, d / 2 + 0.055);
  const knob = addMesh(new THREE.SphereGeometry(0.05, 8, 6), mats.bamboo, doorX + doorW * 0.3, floorY + doorH * 0.47, d / 2 + 0.12);
  knob.castShadow = false;

  // Lit windows with frames, mullions and a soft warm halo
  const winW = 0.66;
  const winH = 0.76;
  const winY = floorY + Math.min(wallH * 0.58, wallH - winH / 2 - 0.26);
  const winXs = spec.windowCount === 2 ? [-w * 0.3, w * 0.3] : [w * 0.2];
  const frameMat = mats.darkWood;
  for (const wx of winXs) {
    addMesh(new THREE.BoxGeometry(winW + 0.16, winH + 0.16, 0.07), frameMat, wx, winY, d / 2 + 0.03);
    const winMat = windowMats[Math.floor(rand() * windowMats.length)];
    addMesh(new THREE.BoxGeometry(winW, winH, 0.09), winMat, wx, winY, d / 2 + 0.05);
    const mV = addMesh(new THREE.BoxGeometry(0.045, winH, 0.11), frameMat, wx, winY, d / 2 + 0.065);
    mV.castShadow = false;
    const mH = addMesh(new THREE.BoxGeometry(winW, 0.045, 0.11), frameMat, wx, winY + winH * 0.12, d / 2 + 0.065);
    mH.castShadow = false;
    // Sill
    const sill = addMesh(new THREE.BoxGeometry(winW + 0.24, 0.07, 0.14), mats.bamboo, wx, winY - winH / 2 - 0.1, d / 2 + 0.07);
    sill.castShadow = false;
    const halo = new THREE.Sprite(windowGlowMat);
    halo.position.set(wx, winY, d / 2 + 0.32);
    halo.scale.set(1.55, 1.4, 1);
    g.add(halo);
  }

  // Little detail by the door: water jar or flower pot
  if (!isKubo) {
    const potMat = new THREE.MeshStandardMaterial({ color: '#b8683f', roughness: 0.86 });
    const pot = addMesh(
      new THREE.CylinderGeometry(0.17, 0.12, 0.28, 10),
      potMat,
      winXs[0] - Math.sign(winXs[0]) * 0.55,
      0.36,
      d / 2 + 0.18
    );
    pot.castShadow = false;
    const bush = addMesh(
      new THREE.SphereGeometry(0.2, 8, 6),
      new THREE.MeshStandardMaterial({ color: '#3e7a3d', roughness: 0.88 }),
      pot.position.x,
      0.62,
      d / 2 + 0.18
    );
    bush.castShadow = false;
  }
  return g;
}

function zzFrontDeck(d: number, porch: number): number {
  return d / 2 + porch + 0.02;
}

function houseRoofColor(seed: number): string {
  const palette = ['#7c8b8f', '#8f6a55', '#5d7f70', '#96744f', '#6e7c8a'];
  return palette[seed % palette.length];
}

function houseDoorColor(seed: number): string {
  const palette = ['#6b3f28', '#3f6480', '#7a4a2a', '#4b7057', '#805032'];
  return palette[seed % palette.length];
}

/** The walker's own home: a warm, larger bahay kubo at the end of the lane. */
function buildOwnHome(
  mats: {
    thatch: THREE.MeshStandardMaterial;
    sawali: THREE.MeshStandardMaterial;
    darkWood: THREE.MeshStandardMaterial;
    bamboo: THREE.MeshStandardMaterial;
  },
  windowMats: THREE.MeshStandardMaterial[],
  windowGlowMat: THREE.SpriteMaterial
): THREE.Group {
  const g = new THREE.Group();
  const w = 4.3;
  const d = 3.5;
  const wallH = 2.4;
  const stiltH = 1.14;
  const floorY = stiltH + 0.16;
  const porch = 1.55;
  const deckW = w + 0.95;
  const deckD = d + porch + 0.3;
  const deckCenterZ = porch / 2 - 0.05;
  const addMesh = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.receiveShadow = true;
    g.add(m);
    return m;
  };

  // Stilts
  const stiltGeo = new THREE.CylinderGeometry(0.12, 0.14, stiltH, 10);
  const szFront = deckCenterZ + deckD / 2 - 0.22;
  const szBack = deckCenterZ - deckD / 2 + 0.22;
  for (const sx of [-deckW / 2 + 0.25, 0, deckW / 2 - 0.25]) {
    for (const sz of [szFront, szBack]) addMesh(stiltGeo, mats.darkWood, sx, stiltH / 2, sz);
  }
  // Deck
  addMesh(new THREE.BoxGeometry(deckW, 0.18, deckD), mats.bamboo, 0, stiltH - 0.07, deckCenterZ);
  const deckFrontZ = deckCenterZ + deckD / 2;
  addMesh(new THREE.BoxGeometry(deckW + 0.06, 0.13, 0.13), mats.darkWood, 0, stiltH - 0.07, deckFrontZ);
  // Steps down from the porch toward the lane (+Z)
  for (let i = 0; i < 4; i++) {
    const sy = floorY - 0.26 - i * 0.27;
    const step = addMesh(
      new THREE.BoxGeometry(1.5 - i * 0.03, 0.13, 0.38),
      mats.darkWood,
      0,
      Math.max(0.09, sy),
      deckFrontZ + 0.26 + i * 0.33
    );
    step.castShadow = true;
  }
  // Low step side blocks
  for (const sx of [-0.84, 0.84]) {
    const rail = addMesh(new THREE.CylinderGeometry(0.06, 0.07, 1.25, 8), mats.bamboo, sx, 0.66, deckFrontZ + 0.42);
    rail.rotation.x = -0.5;
  }

  // Porch posts holding the roof
  const postGeo = new THREE.CylinderGeometry(0.085, 0.095, floorY + wallH - stiltH, 8);
  for (const sx of [-deckW / 2 + 0.22, -0.92, 0.92, deckW / 2 - 0.22]) {
    addMesh(postGeo, mats.darkWood, sx, stiltH + (floorY + wallH - stiltH) / 2 - 0.05, deckFrontZ - 0.08);
  }
  // Front beam + simple railing either side of the steps
  addMesh(new THREE.BoxGeometry(deckW, 0.12, 0.12), mats.darkWood, 0, floorY + wallH - 0.12, deckFrontZ - 0.08);
  for (const side of [-1, 1] as const) {
    const railX = side * (0.98 + (deckW / 2 - 0.24 - 0.98) / 2);
    const railLen = deckW / 2 - 0.24 - 0.98;
    addMesh(new THREE.BoxGeometry(railLen, 0.07, 0.07), mats.bamboo, railX, floorY + 0.52, deckFrontZ - 0.08);
    for (let k = 0; k < 3; k++) {
      addMesh(
        new THREE.CylinderGeometry(0.035, 0.04, 0.5, 6),
        mats.bamboo,
        side * (1.08 + (k * railLen) / 2),
        floorY + 0.27,
        deckFrontZ - 0.08
      );
    }
  }

  // Walls
  addMesh(new THREE.BoxGeometry(w, wallH, d), mats.sawali, 0, floorY + wallH / 2, 0);
  const cornerGeo = new THREE.CylinderGeometry(0.085, 0.085, wallH + 0.1, 8);
  for (const sx of [-w / 2, w / 2]) {
    for (const sz of [-d / 2, d / 2]) {
      addMesh(cornerGeo, mats.darkWood, sx, floorY + wallH / 2, sz);
    }
  }

  // Door (center) + frame + knob + little woven welcome mat
  const doorW = 0.96;
  const doorH = 1.82;
  addMesh(new THREE.BoxGeometry(doorW + 0.2, doorH + 0.18, 0.08), mats.darkWood, 0, floorY + doorH / 2 + 0.03, d / 2 + 0.035);
  addMesh(
    new THREE.BoxGeometry(doorW, doorH, 0.11),
    new THREE.MeshStandardMaterial({ color: '#6a4326', roughness: 0.84 }),
    0,
    floorY + doorH / 2,
    d / 2 + 0.06
  );
  addMesh(new THREE.BoxGeometry(doorW - 0.28, 0.09, 0.035), mats.bamboo, 0, floorY + doorH * 0.66, d / 2 + 0.125);
  addMesh(new THREE.BoxGeometry(doorW - 0.28, 0.09, 0.035), mats.bamboo, 0, floorY + doorH * 0.34, d / 2 + 0.125);
  const knob = addMesh(new THREE.SphereGeometry(0.055, 8, 6), mats.bamboo, 0.3, floorY + doorH * 0.48, d / 2 + 0.135);
  knob.castShadow = false;

  // Warm lit front windows left/right of the door + one side window
  const winW = 0.82;
  const winH = 0.9;
  const winY = floorY + 1.38;
  for (const wx of [-1.38, 1.38]) {
    addMesh(new THREE.BoxGeometry(winW + 0.2, winH + 0.2, 0.08), mats.darkWood, wx, winY, d / 2 + 0.035);
    addMesh(new THREE.BoxGeometry(winW, winH, 0.1), windowMats[0], wx, winY, d / 2 + 0.06);
    addMesh(new THREE.BoxGeometry(0.05, winH, 0.12), mats.darkWood, wx, winY, d / 2 + 0.08);
    addMesh(new THREE.BoxGeometry(winW, 0.05, 0.12), mats.darkWood, wx, winY + 0.08, d / 2 + 0.08);
    addMesh(new THREE.BoxGeometry(winW + 0.3, 0.08, 0.16), mats.bamboo, wx, winY - winH / 2 - 0.12, d / 2 + 0.08);
    // Open sawali shutters propped beside the window
    for (const side of [-1, 1] as const) {
      const sh = addMesh(
        new THREE.BoxGeometry(0.32, winH + 0.04, 0.06),
        mats.thatch,
        wx + side * (winW / 2 + 0.23),
        winY,
        d / 2 + 0.12
      );
      sh.rotation.y = side * 0.3;
    }
    const halo = new THREE.Sprite(windowGlowMat);
    halo.position.set(wx, winY, d / 2 + 0.45);
    halo.scale.set(2.25, 2.0, 1);
    g.add(halo);
  }
  // Side window (local +X) with its own halo
  addMesh(new THREE.BoxGeometry(0.08, winH + 0.2, winW + 0.2), mats.darkWood, w / 2 + 0.03, winY, -0.1);
  addMesh(new THREE.BoxGeometry(0.1, winH, winW), windowMats[1], w / 2 + 0.055, winY, -0.1);
  addMesh(new THREE.BoxGeometry(0.12, winH, 0.05), mats.darkWood, w / 2 + 0.075, winY, -0.1);
  addMesh(new THREE.BoxGeometry(0.12, 0.05, winW), mats.darkWood, w / 2 + 0.075, winY + 0.08, -0.1);
  const sideHalo = new THREE.Sprite(windowGlowMat);
  sideHalo.position.set(w / 2 + 0.48, winY, -0.1);
  sideHalo.scale.set(2.1, 1.9, 1);
  g.add(sideHalo);

  // Roof (thatch gable) covering walls + porch
  const roofBaseY = floorY + wallH;
  const halfSpan = d / 2 + porch + 0.5;
  const rise = 1.62;
  const roofCenterZ = porch * 0.55;
  const angle = Math.atan2(rise, halfSpan);
  const slopeLen = Math.hypot(halfSpan, rise) + 0.4;
  const slopeGeo = new THREE.BoxGeometry(w + 1.25, 0.34, slopeLen);
  const front = addMesh(slopeGeo, mats.thatch, 0, roofBaseY + rise / 2 + 0.06, roofCenterZ + halfSpan / 2);
  front.rotation.x = angle;
  const back = addMesh(slopeGeo, mats.thatch, 0, roofBaseY + rise / 2 + 0.06, roofCenterZ - halfSpan / 2);
  back.rotation.x = -angle;
  const ridge = addMesh(new THREE.CylinderGeometry(0.17, 0.17, w + 1.5, 10), mats.darkWood, 0, roofBaseY + rise + 0.1, roofCenterZ);
  ridge.rotation.z = Math.PI / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-d / 2, 0);
  shape.lineTo(d / 2, 0);
  shape.lineTo(0, rise);
  shape.closePath();
  const gableGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.12, bevelEnabled: false });
  for (const sx of [-1, 1]) {
    const gable = addMesh(gableGeo, mats.sawali, sx * (w / 2 + 0.055), roofBaseY - 0.05, 0);
    gable.rotation.y = Math.PI / 2;
  }

  // Hanging porch lantern beside the door (uses the same warm emissive as windows)
  const lanternX = 1.62;
  const lanternZ = d / 2 + 0.75;
  addMesh(new THREE.CylinderGeometry(0.012, 0.012, 0.42, 6), mats.darkWood, lanternX, roofBaseY - 0.22, lanternZ);
  addMesh(new THREE.CylinderGeometry(0.07, 0.13, 0.07, 8), mats.darkWood, lanternX, roofBaseY - 0.43, lanternZ);
  addMesh(new THREE.SphereGeometry(0.13, 12, 10), windowMats[2], lanternX, roofBaseY - 0.59, lanternZ);
  addMesh(new THREE.CylinderGeometry(0.12, 0.07, 0.07, 8), mats.darkWood, lanternX, roofBaseY - 0.74, lanternZ);
  const lanternHalo = new THREE.Sprite(windowGlowMat);
  lanternHalo.position.set(lanternX, roofBaseY - 0.59, lanternZ + 0.18);
  lanternHalo.scale.set(2.05, 2.05, 1);
  g.add(lanternHalo);

  // Flower pots flanking the steps
  const potMat = new THREE.MeshStandardMaterial({ color: '#b8653d', roughness: 0.86 });
  const leafMat = new THREE.MeshStandardMaterial({ color: '#3c7d3d', roughness: 0.86 });
  const flowerMat = new THREE.MeshStandardMaterial({
    color: '#ffd257',
    emissive: '#c28a18',
    emissiveIntensity: 0.5,
    roughness: 0.6,
  });
  for (const sx of [-1.32, 1.3]) {
    addMesh(new THREE.CylinderGeometry(0.25, 0.17, 0.36, 10), potMat, sx, 0.18, deckFrontZ + 0.44);
    addMesh(new THREE.SphereGeometry(0.32, 10, 8), leafMat, sx, 0.56, deckFrontZ + 0.44);
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + sx;
      addMesh(new THREE.SphereGeometry(0.075, 7, 5), flowerMat, sx + Math.cos(a) * 0.2, 0.76 + (k % 2) * 0.08, deckFrontZ + 0.44 + Math.sin(a) * 0.18);
    }
  }
  return g;
}

function buildWalkHomeEnvironment(
  maxAniso: number,
  swayingCanopies: THREE.Group[],
  swayingPlants: THREE.Group[]
): WalkHomeEnvironment {
  const group = new THREE.Group();
  const rand = mulberry32(97531);

  const thatchTex = createThatchTexture(maxAniso);
  thatchTex.repeat.set(2.4, 2.0);
  const sawaliTex = createSawaliWallTexture(maxAniso);
  sawaliTex.repeat.set(2.0, 1.5);
  const mats = {
    thatch: new THREE.MeshStandardMaterial({ map: thatchTex, roughness: 0.96, side: THREE.DoubleSide }),
    sawali: new THREE.MeshStandardMaterial({ map: sawaliTex, roughness: 0.9 }),
    darkWood: new THREE.MeshStandardMaterial({ color: '#5b3b22', roughness: 0.88 }),
    bamboo: new THREE.MeshStandardMaterial({ color: '#b99253', roughness: 0.8 }),
    corrugatedByColor: new Map<string, THREE.MeshStandardMaterial>(),
    terracotta: new THREE.MeshStandardMaterial({ color: '#b55f3d', roughness: 0.9 }),
  };

  // Shared warm window materials (emissive intensity animated by mood)
  const windowMats: THREE.MeshStandardMaterial[] = [
    new THREE.MeshStandardMaterial({
      color: '#ffcf7a',
      emissive: '#ffad42',
      emissiveIntensity: 2.4,
      roughness: 0.45,
    }),
    new THREE.MeshStandardMaterial({
      color: '#ffd995',
      emissive: '#ffc25c',
      emissiveIntensity: 2.2,
      roughness: 0.42,
    }),
    new THREE.MeshStandardMaterial({
      color: '#ffc46a',
      emissive: '#ffa53a',
      emissiveIntensity: 2.5,
      roughness: 0.48,
    }),
  ];
  const glowTex = createRadialGlowTexture(
    [
      [0, 'rgba(255,236,182,0.95)'],
      [0.32, 'rgba(255,191,98,0.58)'],
      [0.68, 'rgba(255,153,62,0.2)'],
      [1, 'rgba(255,140,40,0)'],
    ],
    128
  );
  const windowGlowMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: '#ffd08a',
    transparent: true,
    opacity: 0.3,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });

  // Lush night-village ground
  const grassTex = createFieldGroundTexture(maxAniso);
  grassTex.repeat.set(14, 14);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(96, 96),
    new THREE.MeshStandardMaterial({ map: grassTex, color: '#8e9a7c', roughness: 0.98 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, 0.018, -8);
  ground.receiveShadow = true;
  group.add(ground);

  // Dirt village road with grassy shoulders (no lane markings)
  const roadTex = createPathTexture(maxAniso);
  roadTex.repeat.set(1, 11);
  const road = new THREE.Mesh(
    new THREE.PlaneGeometry(4.6, 74),
    new THREE.MeshStandardMaterial({
      map: roadTex,
      roughness: 0.95,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0.032, -9);
  road.receiveShadow = true;
  group.add(road);

  // Houses along both sides of the lane (fronts facing the road)
  const houseDefs: Array<{
    side: -1 | 1;
    z: number;
    spec: WalkHouseSpec;
  }> = [];
  const zRow = [14.2, 11.3, 8.4, 5.5, 2.6, -0.3, -3.2, -6.0, -8.8, -11.6];
  const hues = ['#d8bd8f', '#b9c7b0', '#d7a26f', '#c9b09a', '#c8d0bf', '#dcc49a', '#bfa98a', '#d1a47f'];
  for (const side of [-1, 1] as const) {
    zRow.forEach((zBase, i) => {
      const z = zBase + (side === 1 ? (i % 2 === 0 ? -0.35 : 0.25) : 0);
      const variant = (i + (side === 1 ? 3 : 0)) % 5;
      const kind: WalkHouseSpec['kind'] = variant === 0 || variant === 3 ? 'kubo' : variant === 4 ? 'stone' : 'cottage';
      if (kind === 'kubo') {
        houseDefs.push({
          side,
          z,
          spec: {
            kind,
            width: 2.9 + rand() * 0.6,
            depth: 2.75 + rand() * 0.35,
            wallH: 1.95 + rand() * 0.2,
            wallColor: hues[(i + (side === 1 ? 2 : 0)) % hues.length],
            roof: 'thatch',
            windowCount: variant === 3 ? 2 : 1,
            seed: 100 + i * 7 + (side === 1 ? 31 : 0),
          },
        });
      } else if (kind === 'stone') {
        houseDefs.push({
          side,
          z,
          spec: {
            kind,
            width: 3.3 + rand() * 0.5,
            depth: 2.9 + rand() * 0.35,
            wallH: 2.05 + rand() * 0.15,
            wallColor: hues[(i + 1) % hues.length],
            roof: 'hip',
            windowCount: 2,
            seed: 200 + i * 7 + (side === 1 ? 37 : 0),
          },
        });
      } else {
        const rooftops: WalkHouseSpec['roof'][] = ['corrugated', 'corrugated', 'terracotta'];
        houseDefs.push({
          side,
          z,
          spec: {
            kind,
            width: 3.35 + rand() * 0.75,
            depth: 2.9 + rand() * 0.5,
            wallH: 2.1 + rand() * 0.3,
            wallColor: hues[(i + (side === 1 ? 3 : 0)) % hues.length],
            roof: rooftops[(i + (side === 1 ? 1 : 0)) % rooftops.length],
            windowCount: 2,
            seed: 300 + i * 9 + (side === 1 ? 41 : 0),
          },
        });
      }
    });
  }
  for (const def of houseDefs) {
    const house = buildWalkHouse(def.spec, mats, windowMats, windowGlowMat);
    const sideX = def.side * 7.0;
    house.position.set(sideX, 0, def.z);
    house.rotation.y = def.side === -1 ? Math.PI / 2 : -Math.PI / 2;
    group.add(house);
  }

  // Own home at the end of the lane, facing the walker
  const ownHome = buildOwnHome(mats, windowMats, windowGlowMat);
  ownHome.position.set(0, 0, -17.25);
  group.add(ownHome);

  // Bamboo fences with a gate gap in front of every house
  const fenceX = 3.98;
  const picketMatrices: THREE.Matrix4[] = [];
  const railMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  const zHouseList = houseDefs.filter((h) => h.side === -1).map((h) => h.z);
  for (const side of [-1, 1] as const) {
    for (let z = 22.5; z > -12.9; z -= 0.52) {
      const nearGate = zHouseList.some((hz) => Math.abs(z - hz) < 0.86);
      if (nearGate) continue;
      dummy.position.set(side * fenceX, 0.49 + (rand() - 0.5) * 0.05, z);
      dummy.rotation.set(0, (rand() - 0.5) * 0.12, (rand() - 0.5) * 0.06);
      dummy.scale.set(1, 0.92 + rand() * 0.16, 1);
      dummy.updateMatrix();
      picketMatrices.push(dummy.matrix.clone());
    }
    // Horizontal rails: continuous runs broken at gates
    let runStart: number | null = null;
    for (let z = 22.5; z >= -13.4; z -= 0.25) {
      const open = zHouseList.some((hz) => Math.abs(z - hz) < 0.92) || z < -13.0;
      if (!open && runStart === null) runStart = z;
      if ((open || z - 0.25 < -13.4) && runStart !== null) {
        const runEnd = open ? z : z - 0.25;
        const len = Math.max(0.2, runStart - runEnd);
        const midZ = (runStart + runEnd) / 2;
        for (const ry of [0.46, 0.82]) {
          dummy.position.set(side * (fenceX + 0.055), ry, midZ);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, len);
          dummy.updateMatrix();
          railMatrices.push(dummy.matrix.clone());
        }
        runStart = null;
      }
    }
  }
  const picketGeo = new THREE.CylinderGeometry(0.04, 0.05, 0.98, 6);
  const picketMesh = new THREE.InstancedMesh(
    picketGeo,
    new THREE.MeshStandardMaterial({ color: '#b69358', roughness: 0.86 }),
    picketMatrices.length
  );
  picketMatrices.forEach((m, i) => picketMesh.setMatrixAt(i, m));
  picketMesh.instanceMatrix.needsUpdate = true;
  picketMesh.frustumCulled = false;
  group.add(picketMesh);
  const railGeoTemplate = new THREE.BoxGeometry(0.055, 0.075, 1);
  const railMesh = new THREE.InstancedMesh(
    railGeoTemplate,
    new THREE.MeshStandardMaterial({ color: '#9a7a45', roughness: 0.88 }),
    railMatrices.length
  );
  railMatrices.forEach((m, i) => railMesh.setMatrixAt(i, m));
  railMesh.instanceMatrix.needsUpdate = true;
  railMesh.frustumCulled = false;
  group.add(railMesh);

  // Instanced grass tufts + tiny wildflower stems/heads along both shoulders
  const tuftCount = 360;
  const tuftGeo = new THREE.ConeGeometry(0.13, 0.46, 4);
  tuftGeo.translate(0, 0.23, 0);
  const tuftMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.94 });
  const tufts = new THREE.InstancedMesh(tuftGeo, tuftMat, tuftCount);
  tufts.frustumCulled = false;
  const tuftCol = new THREE.Color();
  const grassColors = ['#4e8a3c', '#5f9a44', '#6fa84c', '#3f7a36', '#7fae4c'];
  for (let i = 0; i < tuftCount; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * (2.38 + rand() * 1.5);
    const z = 23 - rand() * 36.8;
    const h = 0.55 + rand() * 0.85;
    dummy.position.set(x, 0.02, z);
    dummy.rotation.set(0, rand() * Math.PI * 2, (rand() - 0.5) * 0.25);
    dummy.scale.set(0.8 + rand() * 0.7, h, 0.8 + rand() * 0.6);
    dummy.updateMatrix();
    tufts.setMatrixAt(i, dummy.matrix);
    tuftCol.set(grassColors[Math.floor(rand() * grassColors.length)]);
    tufts.setColorAt(i, tuftCol);
  }
  tufts.instanceMatrix.needsUpdate = true;
  if (tufts.instanceColor) tufts.instanceColor.needsUpdate = true;
  group.add(tufts);

  const flowerCount = 70;
  const flowerStemGeo = new THREE.CylinderGeometry(0.012, 0.016, 0.34, 5);
  flowerStemGeo.translate(0, 0.17, 0);
  const flowerStems = new THREE.InstancedMesh(
    flowerStemGeo,
    new THREE.MeshStandardMaterial({ color: '#3e7f34', roughness: 0.9 }),
    flowerCount
  );
  const flowerHeads = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.06, 7, 5),
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.7, emissive: '#272218', emissiveIntensity: 0.3 }),
    flowerCount
  );
  flowerStems.frustumCulled = false;
  flowerHeads.frustumCulled = false;
  const flowerPalette = ['#ffffff', '#ffe27a', '#ffb6c9', '#ffd0a0', '#d3b4ff'];
  const fCol = new THREE.Color();
  for (let i = 0; i < flowerCount; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * (2.42 + rand() * 1.35);
    const z = 22.5 - rand() * 35.6;
    const sh = 0.7 + rand() * 0.7;
    dummy.position.set(x, 0.02, z);
    dummy.rotation.set(0, 0, (rand() - 0.5) * 0.28);
    dummy.scale.set(1, sh, 1);
    dummy.updateMatrix();
    flowerStems.setMatrixAt(i, dummy.matrix);
    dummy.position.set(x + (rand() - 0.5) * 0.05, 0.02 + 0.34 * sh, z + (rand() - 0.5) * 0.05);
    dummy.rotation.set(0, rand() * Math.PI, 0);
    const hs = 0.8 + rand() * 0.55;
    dummy.scale.set(hs, hs * 0.72, hs);
    dummy.updateMatrix();
    flowerHeads.setMatrixAt(i, dummy.matrix);
    fCol.set(flowerPalette[Math.floor(rand() * flowerPalette.length)]);
    flowerHeads.setColorAt(i, fCol);
  }
  flowerStems.instanceMatrix.needsUpdate = true;
  flowerHeads.instanceMatrix.needsUpdate = true;
  if (flowerHeads.instanceColor) flowerHeads.instanceColor.needsUpdate = true;
  group.add(flowerStems, flowerHeads);

  // Street lamps with warm glowing bulbs (no extra Three.js lights)
  const lampBulbMat = new THREE.MeshStandardMaterial({
    color: '#ffe4a4',
    emissive: '#ffc66a',
    emissiveIntensity: 2.6,
    roughness: 0.4,
  });
  const lampGlowMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: '#ffd48a',
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const lampPostMat = new THREE.MeshStandardMaterial({ color: '#4d3a28', roughness: 0.88 });
  const lampDefs: Array<[number, number]> = [
    [-1, 10.4],
    [1, 6.2],
    [-1, 1.4],
    [1, -3.6],
    [-1, -7.5],
    [1, -10.8],
  ];
  for (const [side, lz] of lampDefs) {
    const lx = side * 2.96;
    const g = new THREE.Group();
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.075, 2.72, 8), lampPostMat);
    post.position.y = 1.36;
    g.add(post);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.06, 0.06), lampPostMat);
    arm.position.set(-side * 0.28, 2.66, 0);
    g.add(arm);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.19, 0.14, 6), lampPostMat);
    cap.position.set(-side * 0.55, 2.58, 0);
    g.add(cap);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.135, 10, 8), lampBulbMat);
    bulb.position.set(-side * 0.55, 2.45, 0);
    g.add(bulb);
    const halo = new THREE.Sprite(lampGlowMat);
    halo.position.set(-side * 0.55, 2.45, 0.12);
    halo.scale.set(1.75, 1.75, 1);
    g.add(halo);
    g.position.set(lx, 0, lz);
    group.add(g);
  }

  // Trees and greenery: mango, coconut palms, banana plants, bamboo
  const treeSpots: Array<[number, number, number]> = [
    [-8.6, -11.9, 1.02],
    [8.9, -12.4, 0.96],
    [-8.9, -1.8, 1.06],
    [9.0, 2.9, 1.0],
    [-9.2, 8.9, 1.02],
    [8.8, 11.5, 0.95],
  ];
  treeSpots.forEach(([tx, tz, sc], idx) => {
    const tree = buildMangoTree(5100 + idx * 17, false);
    tree.group.position.set(tx, 0, tz);
    tree.group.scale.setScalar(sc);
    group.add(tree.group);
    swayingCanopies.push(tree.canopy);
  });
  const palmSpots: Array<[number, number, number]> = [
    [-9.8, -15.0, 1.02],
    [9.6, -16.2, 1.05],
    [-10.2, 4.4, 1.0],
    [10.4, 8.1, 0.98],
  ];
  palmSpots.forEach(([px, pz, sc], idx) => {
    const palm = buildCoconutPalm(620 + idx * 13);
    palm.position.set(px, 0, pz);
    palm.scale.setScalar(sc);
    group.add(palm);
    swayingPlants.push(palm);
  });
  const bananaSpots: Array<[number, number, number]> = [
    [-3.9, -15.4, 0.95],
    [3.85, -15.8, 0.9],
    [-4.1, -19.8, 1.0],
    [4.3, -20.2, 0.92],
  ];
  bananaSpots.forEach(([bx, bz, sc], idx) => {
    const bp = buildBananaPlant(7100 + idx * 19);
    bp.position.set(bx, 0, bz);
    bp.scale.setScalar(sc);
    group.add(bp);
    swayingPlants.push(bp);
  });
  const bambooLeft = buildBambooClump(8110);
  bambooLeft.position.set(-6.6, 0, -19.9);
  bambooLeft.scale.setScalar(1.02);
  group.add(bambooLeft);
  swayingPlants.push(bambooLeft);
  const bambooRight = buildBambooClump(8133);
  bambooRight.position.set(6.9, 0, -20.6);
  bambooRight.scale.setScalar(0.96);
  group.add(bambooRight);
  swayingPlants.push(bambooRight);

  group.visible = false;
  return { group, windowMats, windowGlowMat, lampBulbMat, lampGlowMat };
}

function deriveAtmosphere(
  bgId: BackgroundId,
  timeOfDay?: TimeOfDay,
  weatherCondition?: WeatherCondition,
  mood?: SceneMood
): MoodConfig {
  // Base mood from timeOfDay when analyzed, otherwise fallback to legacy backgroundId
  const baseKey: BackgroundId =
    timeOfDay === 'night' || timeOfDay === 'dusk'
      ? 'night_village'
      : timeOfDay === 'sunset' || timeOfDay === 'dawn'
        ? 'sunset_farm'
        : bgId;
  const cfg: MoodConfig = { ...(MOODS[baseKey] || MOODS.village_farm) };

  if (timeOfDay === 'dawn') {
    // Fresh sunrise: bright cream horizon rising into soft peach-pink with a
    // clear morning-blue zenith so early-morning scenes never read as sunset.
    cfg.skyTop = '#4a7cc4';
    cfg.skyMid = '#f6b99f';
    cfg.skyHorizon = '#fff0d8';
    cfg.skyGlow = 0.8;
    cfg.fogColor = '#ecd8cc';
    cfg.sunColor = '#ffd6ad';
    cfg.sunIntensity = 1.6;
    cfg.sunPos = [14, 11, -18];
    cfg.cloudTop = '#fff6ec';
    cfg.cloudBottom = '#e3c6d2';
    cfg.hutGlow = 1.2;
  } else if (timeOfDay === 'noon') {
    cfg.skyTop = '#1f76cf';
    cfg.skyMid = '#59acea';
    cfg.skyHorizon = '#e6f1f4';
    cfg.skyGlow = 0.55;
    cfg.sunIntensity = 2.0;
    cfg.sunPos = [6, 28, 12];
  } else if (timeOfDay === 'afternoon') {
    cfg.skyTop = '#2a74c9';
    cfg.skyMid = '#67afe8';
    cfg.skyHorizon = '#ffe4b8';
    cfg.fogColor = '#d2dfe4';
    cfg.skyGlow = 0.7;
    cfg.sunColor = '#ffe1a3';
    cfg.sunIntensity = 1.85;
    cfg.sunPos = [-12, 16, 10];
    cfg.hutGlow = 0.5;
  } else if (timeOfDay === 'dusk') {
    cfg.skyTop = '#1c2757';
    cfg.skyMid = '#5f4577';
    cfg.skyHorizon = '#e38a6e';
    cfg.skyGlow = 0.75;
    cfg.fogColor = '#554c72';
    cfg.sunColor = '#ffab7c';
    cfg.sunIntensity = 1.15;
    cfg.hutGlow = 2.5;
    cfg.showStars = true;
    cfg.sunDiscColor = '#ffd2a0';
  }

  // Layer weather condition softly over sky, lights, clouds & fog
  if (weatherCondition === 'cloudy') {
    cfg.skyTop = '#5f7c99';
    cfg.skyMid = '#93a9bd';
    cfg.skyHorizon = '#d5dde3';
    cfg.fogColor = '#c6d0d8';
    cfg.skyGlow *= 0.35;
    cfg.cloudTop = '#eef2f6';
    cfg.cloudBottom = '#a8b7c4';
    cfg.sunIntensity *= 0.68;
    cfg.sunDiscOpacity = 0.2;
  } else if (weatherCondition === 'rainy' || weatherCondition === 'stormy') {
    const storm = weatherCondition === 'stormy';
    cfg.skyTop = storm ? '#2e3b4a' : '#4a5f75';
    cfg.skyMid = storm ? '#4a5c6e' : '#73899e';
    cfg.skyHorizon = storm ? '#6e7e8c' : '#a8b8c7';
    cfg.fogColor = storm ? '#5c6b78' : '#96a7b5';
    cfg.skyGlow *= 0.15;
    cfg.fogNear = storm ? 16 : 20;
    cfg.fogFar = storm ? 78 : 96;
    cfg.cloudTop = storm ? '#8d9aa6' : '#c0cdd9';
    cfg.cloudBottom = storm ? '#495663' : '#758799';
    cfg.sunIntensity *= storm ? 0.4 : 0.52;
    cfg.hemiIntensity *= 0.78;
    cfg.sunDiscOpacity = 0;
  } else if (weatherCondition === 'foggy') {
    cfg.fogNear = 14;
    cfg.fogFar = 72;
    cfg.skyGlow *= 0.3;
    cfg.sunIntensity *= 0.76;
    cfg.sunDiscOpacity = 0.25;
  } else if (weatherCondition === 'starry') {
    cfg.showStars = true;
  }

  // Gentle mood grading while preserving clarity
  if (mood === 'mysterious' || mood === 'dramatic') {
    cfg.fogFar = Math.min(cfg.fogFar, 80);
  } else if (mood === 'magical') {
    cfg.hutGlow = Math.max(cfg.hutGlow, 1.5);
  }

  return cfg;
}

export class ThreeStoryWorld {
  public readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private pmremGenerator: THREE.PMREMGenerator;

  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private fog: THREE.Fog;
  private skyMat: THREE.ShaderMaterial;
  private sunDiscMat: THREE.SpriteMaterial;
  private sunDisc: THREE.Sprite;
  private cloudTopMat: THREE.MeshBasicMaterial;
  private cloudBottomMat: THREE.MeshBasicMaterial;
  private clouds: Array<{ group: THREE.Group; speed: number; baseX: number }> = [];
  private starPoints: THREE.Points;

  private mtnNearMat: THREE.MeshStandardMaterial;
  private mtnMidMat: THREE.MeshStandardMaterial;
  private mtnFarMat: THREE.MeshStandardMaterial;
  private hutWindowMat: THREE.MeshStandardMaterial;
  private hutLanternLight: THREE.PointLight;
  private charLanternLight: THREE.PointLight;

  private windUniforms = { uTime: { value: 0 } };
  private riceInstanced: THREE.InstancedMesh;
  private grassInstanced: THREE.InstancedMesh;
  private villageDecorGroup: THREE.Group;
  private pathFlowers: THREE.InstancedMesh;
  private pathFlowerStems: THREE.InstancedMesh;
  private critters: Array<{
    group: THREE.Group;
    head: THREE.Group;
    baseY: number;
    phase: number;
    kind: 'chicken' | 'duck';
  }> = [];
  private butterflies: Array<{
    group: THREE.Group;
    left: THREE.Group;
    right: THREE.Group;
    base: THREE.Vector3;
    phase: number;
  }> = [];
  private swayingCanopies: THREE.Group[] = [];
  private swayingPlants: THREE.Group[] = [];
  private carabaoRig: { group: THREE.Group; head: THREE.Group; tail: THREE.Object3D };
  private birds: Array<{
    group: THREE.Group;
    leftWing: THREE.Group;
    rightWing: THREE.Group;
    speed: number;
    baseX: number;
    baseY: number;
    baseZ: number;
    phase: number;
  }> = [];

  // Fully 3D rigged storybook character standing INSIDE the 3D scene casting real shadows
  private character: CharacterRig;
  private charFillLight: THREE.PointLight;
  private contactShadow: THREE.Mesh;

  private leafMesh: THREE.InstancedMesh;
  private leafData: Array<{ x: number; z: number; speed: number; phase: number }> = [];
  private fireflyPoints: THREE.Points;
  private rainLines: THREE.LineSegments;

  private readonly _dummy = new THREE.Object3D();
  private readonly _lookTarget = new THREE.Vector3();
  private readonly _moonDir = new THREE.Vector3();
  private activeEnvKey = '';
  private renderScale = 1;

  private groundMat: THREE.MeshStandardMaterial;
  private pathMat: THREE.MeshStandardMaterial;
  private dirtPath: THREE.Mesh;
  private pebbleMesh: THREE.InstancedMesh;
  private fieldGroup: THREE.Group;
  private bundGroup: THREE.Group;
  private fenceGroup: THREE.Group;
  private hutGroup: THREE.Group;
  private tropicalTreesGroup: THREE.Group;
  private marketGroup: THREE.Group;
  private marketStallFruits: THREE.Mesh[];
  private cityGroup: THREE.Group;
  private cityWindowMats: THREE.MeshStandardMaterial[];
  private walkHomeGroup: THREE.Group;
  private walkHomeWindowMats: THREE.MeshStandardMaterial[];
  private walkHomeWindowGlowMat: THREE.SpriteMaterial;
  private walkHomeLampBulbMat: THREE.MeshStandardMaterial;
  private walkHomeLampGlowMat: THREE.SpriteMaterial;
  private forestGroup: THREE.Group;
  private waterGroup: THREE.Group;
  private waterMesh: THREE.Mesh;
  private boatGroup: THREE.Group;
  private campfireRig: {
    group: THREE.Group;
    flameOuter: THREE.Mesh;
    flameInner: THREE.Mesh;
    light: THREE.PointLight;
  };
  private wellGroup: THREE.Group;
  private goodsBasketRig: {
    group: THREE.Group;
    items: Array<{ mesh: THREE.Mesh; baseY: number }>;
    itemMat: THREE.MeshStandardMaterial;
  };
  private treasureRig: {
    group: THREE.Group;
    lidPivot: THREE.Group;
    coinsGroup: THREE.Group;
  };
  private flowersGroup: THREE.Group;
  private lanternPostRig: {
    group: THREE.Group;
    bulbMat: THREE.MeshBasicMaterial;
    light: THREE.PointLight;
  };

  // Hero market stall staging (vendor behind counter + sequential buyers)
  private heroStall: HeroStallRig | null = null;
  private heroStallGoodsColor = '';
  private buyers: BuyerRig[] = [];
  private purchaseBag: { group: THREE.Group; dispose(): void } | null = null;
  private purchaseBagColor = '';
  private payCoin: { mesh: THREE.Mesh; dispose(): void } | null = null;
  private heroStallAnchor = new THREE.Group();

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = THREE_WIDTH;
    this.canvas.height = THREE_HEIGHT;

    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return false;
      }
    })();

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: !isSoftwareGl,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(THREE_WIDTH, THREE_HEIGHT, false);
    this.renderer.setPixelRatio(1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    this.scene = new THREE.Scene();
    this.fog = new THREE.Fog('#e9f0ec', 20, 112);
    this.scene.fog = this.fog;

    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = this.pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.16;

    this.camera = new THREE.PerspectiveCamera(45, THREE_WIDTH / THREE_HEIGHT, 0.2, 280);
    this.camera.position.set(0, 2.25, 6.2);

    // 1. Rich gradient sky dome with a soft warm halo around the sun / moon
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTop: { value: new THREE.Color('#2b78cf') },
        uMid: { value: new THREE.Color('#6fb6ec') },
        uHorizon: { value: new THREE.Color('#f5e7c9') },
        uGlowColor: { value: new THREE.Color('#fff4c8') },
        uSunDir: { value: new THREE.Vector3(20, 36, -126).normalize() },
        uGlowStrength: { value: 0.55 },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uTop;
        uniform vec3 uMid;
        uniform vec3 uHorizon;
        uniform vec3 uGlowColor;
        uniform vec3 uSunDir;
        uniform float uGlowStrength;
        varying vec3 vWorldPos;
        void main() {
          vec3 dir = normalize(vWorldPos);
          float h = clamp(dir.y, 0.0, 1.0);
          vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.24, h));
          col = mix(col, uTop, smoothstep(0.22, 0.74, h));
          // Warm atmospheric bloom hugging the sun or moon
          float sd = max(dot(dir, normalize(uSunDir)), 0.0);
          float halo = pow(sd, 6.0) * 0.42 + pow(sd, 26.0) * 0.38 + pow(sd, 80.0) * 0.22;
          col += uGlowColor * halo * uGlowStrength;
          // Subtle dither keeps wide gradients free of banding
          float dither = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
          col += dither / 255.0;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.scene.add(new THREE.Mesh(new THREE.SphereGeometry(200, 32, 20), this.skyMat));

    // Soft glowing sun / moon sprite with layered halo
    const sunDiscTex = createRadialGlowTexture([
      [0.0, 'rgba(255,255,255,1)'],
      [0.13, 'rgba(255,252,240,0.98)'],
      [0.2, 'rgba(255,246,220,0.72)'],
      [0.34, 'rgba(255,238,196,0.3)'],
      [0.6, 'rgba(255,231,174,0.09)'],
      [1.0, 'rgba(255,225,160,0)'],
    ]);
    this.sunDiscMat = new THREE.SpriteMaterial({
      map: sunDiscTex,
      color: '#fff4c8',
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      fog: false,
    });
    this.sunDisc = new THREE.Sprite(this.sunDiscMat);
    this.sunDisc.position.set(20, 36, -126);
    this.sunDisc.scale.setScalar(40);
    this.scene.add(this.sunDisc);

    // Twinkling round stars with warm & cool tints for night moods
    const starCount = 560;
    const starPos = new Float32Array(starCount * 3);
    const starCol = new Float32Array(starCount * 3);
    const sRand = mulberry32(999);
    const starPalette = [
      new THREE.Color('#ffffff'),
      new THREE.Color('#ffffff'),
      new THREE.Color('#fff0c4'),
      new THREE.Color('#c4dcff'),
    ];
    for (let i = 0; i < starCount; i++) {
      const theta = (sRand() - 0.5) * Math.PI * 1.15;
      const phi = 0.16 + sRand() * 1.2;
      const r = 165;
      starPos[i * 3] = Math.sin(theta) * Math.cos(phi) * r;
      starPos[i * 3 + 1] = Math.sin(phi) * r + 8;
      starPos[i * 3 + 2] = -Math.cos(theta) * Math.cos(phi) * r;
      const sc = starPalette[Math.floor(sRand() * starPalette.length)];
      const brightness = 0.72 + sRand() * 0.28;
      starCol[i * 3] = sc.r * brightness;
      starCol[i * 3 + 1] = sc.g * brightness;
      starCol[i * 3 + 2] = sc.b * brightness;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
    const starTex = createRadialGlowTexture(
      [
        [0.0, 'rgba(255,255,255,1)'],
        [0.3, 'rgba(255,255,255,0.85)'],
        [0.62, 'rgba(255,255,255,0.22)'],
        [1.0, 'rgba(255,255,255,0)'],
      ],
      64
    );
    this.starPoints = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({
        map: starTex,
        vertexColors: true,
        size: 2.1,
        sizeAttenuation: true,
        transparent: true,
        depthWrite: false,
        fog: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.starPoints.visible = false;
    this.scene.add(this.starPoints);

    // Soft, fluffy, separate clouds well-spaced across the sky
    this.cloudTopMat = new THREE.MeshBasicMaterial({
      color: '#fffdf7',
      transparent: true,
      opacity: 0.94,
      fog: false,
    });
    this.cloudBottomMat = new THREE.MeshBasicMaterial({
      color: '#dbe9f7',
      transparent: true,
      opacity: 0.88,
      fog: false,
    });
    const cloudLayout: Array<[number, number, number, number, number]> = [
      [-16, 25, -72, 1.4, 0.42],
      [15, 29, -82, 1.65, 0.34],
      [-2, 36, -95, 1.85, 0.28],
      [28, 22, -76, 1.35, 0.48],
      [-32, 30, -90, 1.55, 0.36],
      [-11.5, 19.5, -64, 0.95, 0.5],
      [6.5, 21.5, -68, 1.0, 0.44],
      [19, 35, -98, 1.6, 0.26],
    ];
    cloudLayout.forEach(([cx, cy, cz, scale, speed], idx) => {
      const cg = buildSoftCloud(500 + idx * 29, this.cloudTopMat, this.cloudBottomMat);
      cg.position.set(cx, cy, cz);
      cg.scale.setScalar(scale);
      this.scene.add(cg);
      this.clouds.push({ group: cg, speed, baseX: cx });
    });

    // 2. Warm sunlit key + soft sky fill matching the cartoon character
    this.hemiLight = new THREE.HemisphereLight('#bfe2ff', '#7f6a42', 0.85);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#fff0cc', 1.9);
    this.sunLight.position.set(14, 20, 14);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(isSoftwareGl ? 1024 : 2048, isSoftwareGl ? 1024 : 2048);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 86;
    const d = 24;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.03;
    this.sunLight.shadow.radius = 4;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);
    this.sunLight.target.position.set(0, 0, -9);

    // 3. Layered rounded green and blue mountains fading softly into the distance
    this.mtnNearMat = new THREE.MeshStandardMaterial({ color: '#5da657', roughness: 0.96, vertexColors: true });
    this.mtnMidMat = new THREE.MeshStandardMaterial({ color: '#4f9c92', roughness: 0.97, vertexColors: true });
    this.mtnFarMat = new THREE.MeshStandardMaterial({ color: '#7faec9', roughness: 0.98, vertexColors: true });

    // Near lush rounded rolling green hills
    const nearHills = buildRoundedMountainRidge(
      135,
      26,
      [
        { cx: -28, cz: 0, rx: 16, rz: 10, h: 11 },
        { cx: -9, cz: 2, rx: 13, rz: 9, h: 6.2 },
        { cx: 14, cz: 1, rx: 15, rz: 10, h: 8.5 },
        { cx: 34, cz: 0, rx: 16, rz: 11, h: 12.2 },
      ],
      this.mtnNearMat
    );
    nearHills.position.set(0, 0, -68);
    this.scene.add(nearHills);

    // Mid rounded teal-green mountain range
    const midRange = buildRoundedMountainRidge(
      175,
      32,
      [
        { cx: -42, cz: 0, rx: 24, rz: 12, h: 19 },
        { cx: -14, cz: -1, rx: 20, rz: 11, h: 15.5 },
        { cx: 12, cz: 1, rx: 22, rz: 12, h: 21.5 },
        { cx: 44, cz: -1, rx: 25, rz: 13, h: 18 },
      ],
      this.mtnMidMat
    );
    midRange.position.set(0, 0, -90);
    this.scene.add(midRange);

    // Far misty blue rounded mountain silhouettes
    const farRange = buildRoundedMountainRidge(
      210,
      36,
      [
        { cx: -50, cz: 0, rx: 30, rz: 14, h: 27 },
        { cx: -12, cz: 0, rx: 28, rz: 14, h: 29 },
        { cx: 24, cz: 0, rx: 28, rz: 14, h: 26 },
        { cx: 58, cz: 0, rx: 32, rz: 14, h: 30 },
      ],
      this.mtnFarMat
    );
    farRange.position.set(0, 0, -116);
    this.scene.add(farRange);

    // 4. Valley floor & natural winding dirt path with grass-blended borders
    const fieldTex = createFieldGroundTexture(maxAniso);
    this.groundMat = new THREE.MeshStandardMaterial({ map: fieldTex, roughness: 0.96 });
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(240, 260),
      this.groundMat
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, -0.02, -62);
    ground.receiveShadow = true;
    this.scene.add(ground);

    // Subtle mud paddy bunds (pilapil) separating green & golden paddy beds
    this.bundGroup = new THREE.Group();
    const bundMat = new THREE.MeshStandardMaterial({ color: '#8f7246', roughness: 0.95 });
    for (const [bx, bz, bw, bd] of [
      [-12, -22, 16, 0.55],
      [12, -20, 16, 0.55],
      [12, -34, 18, 0.6],
      [-12, -36, 18, 0.6],
    ]) {
      const bund = new THREE.Mesh(new THREE.BoxGeometry(bw, 0.14, bd), bundMat);
      bund.position.set(bx, 0.04, bz);
      bund.receiveShadow = true;
      this.bundGroup.add(bund);
    }
    this.scene.add(this.bundGroup);

    const pathTex = createPathTexture(maxAniso);
    const pathGeo = new THREE.PlaneGeometry(5.2, 130, 6, 36);
    pathGeo.rotateX(-Math.PI / 2);
    const pPos = pathGeo.attributes.position;
    for (let i = 0; i < pPos.count; i++) {
      const pz = pPos.getZ(i);
      const px = pPos.getX(i);
      // Gentle natural meander into the distance
      const curveX = Math.sin(pz * 0.055 + 0.3) * Math.max(0, (-pz - 8) * 0.075);
      const narrow = pz < -8 ? Math.max(0.5, 1 - (-pz - 8) * 0.0046) : 1;
      pPos.setX(i, px * narrow + curveX);
    }
    pathGeo.computeVertexNormals();
    this.pathMat = new THREE.MeshStandardMaterial({
      map: pathTex,
      roughness: 0.94,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.dirtPath = new THREE.Mesh(pathGeo, this.pathMat);
    this.dirtPath.position.set(0, 0.014, -48);
    this.dirtPath.receiveShadow = true;
    this.scene.add(this.dirtPath);

    // 5. Fewer, more natural varied pebbles (kept subtle so captions read cleanly)
    const pebbleCount = 62;
    const pebbleGeo = new THREE.IcosahedronGeometry(0.1, 1);
    const pebbleMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9 });
    this.pebbleMesh = new THREE.InstancedMesh(pebbleGeo, pebbleMat, pebbleCount);
    this.pebbleMesh.castShadow = true;
    this.pebbleMesh.receiveShadow = true;
    const pRand = mulberry32(414);
    const pebblePalette = ['#9e9588', '#c9bca5', '#b5a790', '#877e73'];
    const pCol = new THREE.Color();
    for (let i = 0; i < pebbleCount; i++) {
      const z = 4.2 - Math.pow(pRand(), 0.78) * 44;
      const sideBias = pRand() > 0.5 ? 1 : -1;
      const x = sideBias * (0.65 + pRand() * 1.15); // Keep center strip cleaner for character & captions
      const s = 0.5 + pRand() * 0.95;
      this._dummy.position.set(x, 0.024 * s, z);
      this._dummy.rotation.set(0, pRand() * Math.PI * 2, 0);
      this._dummy.scale.set(s * (0.95 + pRand() * 0.45), s * 0.36, s * (0.9 + pRand() * 0.4));
      this._dummy.updateMatrix();
      this.pebbleMesh.setMatrixAt(i, this._dummy.matrix);
      pCol.set(pebblePalette[Math.floor(pRand() * pebblePalette.length)]);
      this.pebbleMesh.setColorAt(i, pCol);
    }
    this.pebbleMesh.instanceMatrix.needsUpdate = true;
    if (this.pebbleMesh.instanceColor) this.pebbleMesh.instanceColor.needsUpdate = true;
    this.pebbleMesh.computeBoundingSphere();
    this.scene.add(this.pebbleMesh);

    // 6. Dense green AND golden rice paddies (1,500 swaying 3D rice clumps via InstancedMesh!)
    const riceCount = 1500;
    const riceGeo = createRiceClumpGeometry();
    const riceMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.84,
      side: THREE.DoubleSide,
    });
    riceMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.windUniforms.uTime;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `
          #include <common>
          uniform float uTime;
          `
        )
        .replace(
          '#include <begin_vertex>',
          `
          #include <begin_vertex>
          float tipFactor = clamp(position.y / 1.12, 0.0, 1.0);
          float worldX = 0.0;
          float worldZ = 0.0;
          #ifdef USE_INSTANCING
            worldX = instanceMatrix[3][0];
            worldZ = instanceMatrix[3][2];
          #endif
          float sway = sin(uTime * 1.9 + worldX * 0.42 + worldZ * 0.25) * 0.2;
          float gust = cos(uTime * 1.05 + worldZ * 0.16) * 0.08;
          transformed.x += (sway + gust) * tipFactor * tipFactor;
          transformed.z += sway * 0.4 * tipFactor * tipFactor;
          `
        );
    };

    this.riceInstanced = new THREE.InstancedMesh(riceGeo, riceMat, riceCount);
    this.riceInstanced.receiveShadow = true;
    this.riceInstanced.frustumCulled = false;

    const rRand = mulberry32(777);
    const goldPalette = ['#ecc73d', '#e4b82e', '#f2d558', '#d9b533'];
    const greenPalette = ['#68b33c', '#7bc244', '#589e34', '#8fcc4b'];
    const rCol = new THREE.Color();

    for (let i = 0; i < riceCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const dist = 2.65 + Math.pow(rRand(), 0.72) * 20;
      const z = 5 - rRand() * 62;
      let x = side * dist;

      // Clear neatly around the bahay kubo footprint & carabao spot
      if (side === -1 && x > -7.2 && x < -1.8 && z > -15.6 && z < -8.6) {
        x -= 6.2;
      }
      if (side === 1 && Math.abs(x - 5.2) < 2.1 && Math.abs(z + 23.5) < 2.1) {
        x += 3.2;
      }

      // Alternating rich green & golden rice paddy plots!
      const isGoldenPatch =
        (side === -1 && z > -22) || (side === 1 && z > -20) || (side === 1 && z < -34);
      const pal = isGoldenPatch ? goldPalette : greenPalette;

      const s = 0.72 + rRand() * 0.56;
      this._dummy.position.set(x, 0, z);
      this._dummy.rotation.set(0, rRand() * Math.PI * 2, 0);
      this._dummy.scale.set(s * 1.15, s, s * 1.15);
      this._dummy.updateMatrix();
      this.riceInstanced.setMatrixAt(i, this._dummy.matrix);
      rCol.set(pal[Math.floor(rRand() * pal.length)]);
      this.riceInstanced.setColorAt(i, rCol);
    }
    this.riceInstanced.instanceMatrix.needsUpdate = true;
    if (this.riceInstanced.instanceColor) this.riceInstanced.instanceColor.needsUpdate = true;
    this.riceInstanced.computeBoundingSphere();
    this.scene.add(this.riceInstanced);

    // Soft natural grass verge hugging both dirt path edges
    const grassCount = 220;
    const grassMat = riceMat.clone();
    grassMat.onBeforeCompile = riceMat.onBeforeCompile;
    this.grassInstanced = new THREE.InstancedMesh(riceGeo, grassMat, grassCount);
    this.grassInstanced.frustumCulled = false;
    const edgeColors = ['#4ea335', '#64b83b', '#3f8f2e', '#76c443'];
    for (let i = 0; i < grassCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const x = side * (2.15 + rRand() * 0.65);
      const z = 5.0 - rRand() * 48;
      const s = 0.36 + rRand() * 0.34;
      this._dummy.position.set(x, 0, z);
      this._dummy.rotation.set(0, rRand() * Math.PI * 2, 0);
      this._dummy.scale.set(s * 1.4, s * 0.62, s);
      this._dummy.updateMatrix();
      this.grassInstanced.setMatrixAt(i, this._dummy.matrix);
      rCol.set(edgeColors[Math.floor(rRand() * edgeColors.length)]);
      this.grassInstanced.setColorAt(i, rCol);
    }
    this.grassInstanced.instanceMatrix.needsUpdate = true;
    if (this.grassInstanced.instanceColor) this.grassInstanced.instanceColor.needsUpdate = true;
    this.grassInstanced.computeBoundingSphere();
    this.scene.add(this.grassInstanced);

    // 7. Bamboo fences
    this.fenceGroup = new THREE.Group();
    this.fenceGroup.add(buildBambooFenceSide(-1));
    this.fenceGroup.add(buildBambooFenceSide(1));
    this.scene.add(this.fenceGroup);

    // 8. Bahay Kubo positioned prominently on the left so walls, window, stairs & roof read clearly
    const thatchTex = createThatchTexture(maxAniso);
    const sawaliTex = createSawaliWallTexture(maxAniso);
    const hut = buildBahayKubo(thatchTex, sawaliTex);
    this.hutGroup = hut.group;
    this.hutGroup.position.set(-4.35, 0, -12.6);
    this.hutGroup.rotation.y = 0.48;
    this.hutGroup.scale.setScalar(1.0);
    this.scene.add(this.hutGroup);
    this.hutWindowMat = hut.windowMat;

    this.hutLanternLight = new THREE.PointLight('#ffbb55', 0, 14, 1.5);
    this.hutLanternLight.position.set(-3.3, 2.7, -10.8);
    this.scene.add(this.hutLanternLight);

    // 9. Fuller Mango trees, Banana plants & Coconut palms — pulled back so leaves don't crowd the frame edges!
    this.tropicalTreesGroup = new THREE.Group();
    const mangoSpots: Array<[number, number, number, boolean]> = [
      [5.85, -14.2, 0.96, true],   // Hero mango tree framed neatly on right middle distance
      [-9.8, -26.5, 1.05, true],   // Distant left grove
      [9.4, -31.0, 1.15, true],    // Distant right grove
      [-8.5, -44.0, 1.0, false],
    ];
    mangoSpots.forEach(([tx, tz, sc, hasM], idx) => {
      const m = buildMangoTree(811 + idx * 37, hasM);
      m.group.position.set(tx, 0, tz);
      m.group.scale.setScalar(sc);
      this.tropicalTreesGroup.add(m.group);
      this.swayingCanopies.push(m.canopy);
    });

    // Lush banana plants tucked organically near the hut & fence
    const bananaSpots: Array<[number, number, number]> = [
      [-6.8, -10.2, 0.95],
      [4.55, -10.4, 0.88],
      [-3.8, -20.5, 0.92],
      [7.2, -21.0, 1.0],
    ];
    bananaSpots.forEach(([bx, bz, sc], idx) => {
      const bp = buildBananaPlant(1300 + idx * 23);
      bp.position.set(bx, 0, bz);
      bp.scale.setScalar(sc);
      this.tropicalTreesGroup.add(bp);
      this.swayingPlants.push(bp);
    });

    // Tall graceful coconut palms framing the valley behind the hut & distant hills
    const palmSpots: Array<[number, number, number]> = [
      [-7.6, -18.5, 1.08],
      [8.6, -24.5, 1.15],
      [-12.5, -36.5, 1.2],
      [11.8, -42.0, 1.25],
    ];
    palmSpots.forEach(([px, pz, sc], idx) => {
      const palm = buildCoconutPalm(1200 + idx * 19);
      palm.position.set(px, 0, pz);
      palm.scale.setScalar(sc);
      this.tropicalTreesGroup.add(palm);
      this.swayingPlants.push(palm);
    });
    this.scene.add(this.tropicalTreesGroup);

    // 9a. Storybook village dressing: bamboo groves, distant nipa huts, haystacks,
    //     wildflowers along the lane, plus pecking chickens, ducks & butterflies.
    this.villageDecorGroup = new THREE.Group();

    const bambooSpots: Array<[number, number, number]> = [
      [5.4, -27.5, 1.0],
      [-6.2, -24.0, 1.05],
      [-8.6, -34.0, 1.1],
      [9.0, -36.5, 1.1],
    ];
    bambooSpots.forEach(([bx, bz, sc], idx) => {
      const clump = buildBambooClump(3100 + idx * 17);
      clump.position.set(bx, 0, bz);
      clump.scale.setScalar(sc);
      clump.rotation.y = idx * 1.3;
      this.villageDecorGroup.add(clump);
      this.swayingPlants.push(clump);
    });

    const miniWallMat = new THREE.MeshStandardMaterial({ map: sawaliTex, roughness: 0.9 });
    const miniThatchMat = new THREE.MeshStandardMaterial({
      map: thatchTex,
      roughness: 0.96,
      side: THREE.DoubleSide,
    });
    const miniPostMat = new THREE.MeshStandardMaterial({ color: '#7d5426', roughness: 0.86 });
    const miniHutSpots: Array<[number, number, number, number]> = [
      [-6.8, -49.0, 0.95, 0.35],
      [5.6, -45.0, 1.0, -0.4],
      [10.6, -40.5, 0.85, -0.6],
      [3.1, -56.0, 0.9, 0.15],
    ];
    miniHutSpots.forEach(([hx, hz, sc, rot]) => {
      const mh = buildMiniHut(miniThatchMat, miniWallMat, miniPostMat);
      mh.position.set(hx, 0, hz);
      mh.scale.setScalar(sc);
      mh.rotation.y = rot;
      this.villageDecorGroup.add(mh);
    });

    const haySpots: Array<[number, number, number]> = [
      [-4.9, -22.0, 1.0],
      [4.2, -30.5, 1.05],
      [6.8, -26.5, 0.9],
      [-5.8, -37.0, 1.1],
      [3.9, -41.0, 0.95],
    ];
    haySpots.forEach(([hx, hz, sc], idx) => {
      const hay = buildHaystack(3500 + idx * 13);
      hay.position.set(hx, 0, hz);
      hay.scale.setScalar(sc);
      hay.rotation.y = idx * 0.9;
      this.villageDecorGroup.add(hay);
    });

    // Hazy instanced treeline hugging the base of the hills behind the paddies
    this.villageDecorGroup.add(buildDistantTreeline());

    // Mossy boulders and terracotta palayok pots tucked just behind the lane fences
    this.villageDecorGroup.add(buildRoadsideDecor());

    // Pecking chickens & paddling ducks near the lane (defined early so wildflowers keep clear of them)
    const critterDefs: Array<['chicken' | 'duck', number, number, number, number, number]> = [
      ['chicken', -1.92, -11.0, 0.55, 1.0, 0],
      ['chicken', -1.62, -11.9, -0.45, 0.82, 1],
      ['duck', 1.86, -10.9, -0.5, 1.0, 0],
      ['duck', 2.12, -11.65, 0.35, 0.7, 0],
      ['duck', 1.58, -11.95, 0.15, 0.62, 0],
    ];

    // Wildflowers hugging the grassy verge on both sides of the lane
    const flowerCount = 72;
    const flowerHeadGeo = new THREE.SphereGeometry(0.058, 7, 5);
    const flowerHeadMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.65,
      emissive: '#3a3324',
      emissiveIntensity: 0.28,
    });
    this.pathFlowers = new THREE.InstancedMesh(flowerHeadGeo, flowerHeadMat, flowerCount);
    this.pathFlowers.frustumCulled = false;
    this.pathFlowers.castShadow = false;
    const flowerStemGeo = new THREE.CylinderGeometry(0.012, 0.016, 0.26, 5);
    const flowerStemMat = new THREE.MeshStandardMaterial({ color: '#3f8f35', roughness: 0.85 });
    this.pathFlowerStems = new THREE.InstancedMesh(flowerStemGeo, flowerStemMat, flowerCount);
    this.pathFlowerStems.frustumCulled = false;
    const flowerPalette = ['#ffffff', '#ffe066', '#ff9fb8', '#ffb347', '#c79cf5', '#ff7d7d'];
    const fRand = mulberry32(5150);
    const fCol = new THREE.Color();
    for (let i = 0; i < flowerCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      let fx = side * (1.98 + fRand() * 0.5);
      let fz = 4.6 - fRand() * 27;
      // Resample spots that would poke through the chickens or ducks
      for (let attempt = 0; attempt < 10; attempt++) {
        const blocked = critterDefs.some(([, cx, cz]) => {
          const dx = fx - cx;
          const dz = fz - cz;
          return dx * dx + dz * dz < 0.72 * 0.72;
        });
        if (!blocked) break;
        fx = side * (1.98 + fRand() * 0.5);
        fz = 4.6 - fRand() * 27;
      }
      const stemH = 0.72 + fRand() * 0.5;
      this._dummy.position.set(fx, 0.13 * stemH, fz);
      this._dummy.rotation.set(0, fRand() * Math.PI, (fRand() - 0.5) * 0.22);
      this._dummy.scale.set(1, stemH, 1);
      this._dummy.updateMatrix();
      this.pathFlowerStems.setMatrixAt(i, this._dummy.matrix);

      const headS = 0.8 + fRand() * 0.7;
      this._dummy.position.set(
        fx + (fRand() - 0.5) * 0.06,
        0.24 * stemH + 0.015,
        fz + (fRand() - 0.5) * 0.06
      );
      this._dummy.rotation.set(fRand() * 0.4, fRand() * Math.PI, fRand() * 0.4);
      this._dummy.scale.set(headS, headS * 0.72, headS);
      this._dummy.updateMatrix();
      this.pathFlowers.setMatrixAt(i, this._dummy.matrix);
      fCol.set(flowerPalette[Math.floor(fRand() * flowerPalette.length)]);
      this.pathFlowers.setColorAt(i, fCol);
    }
    this.pathFlowerStems.instanceMatrix.needsUpdate = true;
    this.pathFlowers.instanceMatrix.needsUpdate = true;
    if (this.pathFlowers.instanceColor) this.pathFlowers.instanceColor.needsUpdate = true;
    this.pathFlowerStems.computeBoundingSphere();
    this.pathFlowers.computeBoundingSphere();
    this.villageDecorGroup.add(this.pathFlowerStems, this.pathFlowers);

    // Place the critters in their village spots
    critterDefs.forEach(([kind, cx, cz, rotY, sc, variant], idx) => {
      const crit = kind === 'chicken' ? buildChicken(variant) : buildDuck();
      crit.group.position.set(cx, 0, cz);
      crit.group.rotation.y = rotY;
      crit.group.scale.setScalar(sc);
      this.villageDecorGroup.add(crit.group);
      this.critters.push({
        group: crit.group,
        head: crit.head,
        baseY: 0,
        phase: idx * 1.9 + 0.4,
        kind,
      });
    });
    this.scene.add(this.villageDecorGroup);

    // Butterflies dancing above the verge flowers (hidden at night and in rain)
    const butterflyDefs: Array<[string, number, number, number, number]> = [
      ['#ffd447', -1.95, 1.32, -4.2, 0.2],
      ['#ff9f43', 1.85, 1.26, -5.6, 1.5],
      ['#ff7a9c', -1.9, 1.4, -7.4, 2.7],
      ['#8fd3ff', 1.9, 1.3, -8.8, 3.9],
    ];
    butterflyDefs.forEach(([color, bx, by, bz, phase]) => {
      const bf = buildButterfly(color);
      bf.group.position.set(bx, by, bz);
      this.scene.add(bf.group);
      this.butterflies.push({
        group: bf.group,
        left: bf.left,
        right: bf.right,
        base: new THREE.Vector3(bx, by, bz),
        phase,
      });
    });

    // 9b. Additional dynamic location environments toggled by any pasted story's analysis
    const market = buildMarketEnvironment(maxAniso);
    this.marketGroup = market.group;
    this.marketStallFruits = market.stallFruits;
    this.scene.add(this.marketGroup);

    this.fieldGroup = buildFarmFieldEnvironment(this.windUniforms, maxAniso);
    this.scene.add(this.fieldGroup);

    const city = buildCityEnvironment();
    this.cityGroup = city.group;
    this.cityWindowMats = city.windowMats;
    this.scene.add(this.cityGroup);

    const walkHomeEnv = buildWalkHomeEnvironment(maxAniso, this.swayingCanopies, this.swayingPlants);
    this.walkHomeGroup = walkHomeEnv.group;
    this.walkHomeWindowMats = walkHomeEnv.windowMats;
    this.walkHomeWindowGlowMat = walkHomeEnv.windowGlowMat;
    this.walkHomeLampBulbMat = walkHomeEnv.lampBulbMat;
    this.walkHomeLampGlowMat = walkHomeEnv.lampGlowMat;
    this.scene.add(this.walkHomeGroup);

    this.forestGroup = buildForestEnvironment();
    this.scene.add(this.forestGroup);

    const waterEnv = buildWaterEnvironment();
    this.waterGroup = waterEnv.waterGroup;
    this.waterMesh = waterEnv.waterMesh;
    this.boatGroup = waterEnv.boatGroup;
    this.scene.add(this.waterGroup);
    this.scene.add(this.boatGroup);

    // 9c. Story-object props placed safely beside the path when mentioned in importantObjects
    this.campfireRig = buildCampfireProp();
    this.scene.add(this.campfireRig.group);
    this.scene.add(this.campfireRig.light);
    this.wellGroup = buildWellProp();
    this.scene.add(this.wellGroup);
    this.goodsBasketRig = buildGoodsBasketProp();
    this.scene.add(this.goodsBasketRig.group);
    this.treasureRig = buildTreasureChestProp();
    this.scene.add(this.treasureRig.group);
    this.flowersGroup = buildFlowersProp();
    this.scene.add(this.flowersGroup);
    this.lanternPostRig = buildLanternPostProp();
    this.scene.add(this.lanternPostRig.group);
    this.scene.add(this.lanternPostRig.light);

    // 9d. Hero market stall + buyer rigs (rebuilt per goods kind when staged)
    this.heroStall = buildHeroStall('#ffc21c');
    this.heroStallGoodsColor = '#ffc21c';
    this.heroStallAnchor.add(this.heroStall.group);
    this.scene.add(this.heroStallAnchor);
    for (let i = 0; i < 3; i++) {
      const buyer = createBuyerRig(i);
      buyer.group.visible = false;
      this.scene.add(buyer.group);
      this.buyers.push(buyer);
    }
    this.purchaseBag = buildPurchaseBag('#ffc21c');
    this.purchaseBagColor = '#ffc21c';
    this.scene.add(this.purchaseBag.group);
    this.payCoin = buildCoinMesh();
    this.scene.add(this.payCoin.mesh);

    // 10. Carabao peacefully grazing far in the green rice paddy
    this.carabaoRig = buildCarabao();
    this.carabaoRig.group.position.set(5.2, 0, -23.5);
    this.carabaoRig.group.rotation.y = -2.45;
    this.carabaoRig.group.scale.setScalar(1.05);
    this.scene.add(this.carabaoRig.group);

    // 11. Distant soaring birds across the sky
    const birdConfigs: Array<[number, number, number, number]> = [
      [-6, 17, -48, 1.9],
      [3, 21, -56, 1.5],
      [11, 18.5, -62, 1.75],
      [-14, 22.5, -66, 1.4],
    ];
    birdConfigs.forEach(([bx, by, bz, speed], idx) => {
      const b = buildBird();
      b.group.position.set(bx, by, bz);
      b.group.scale.setScalar(0.95 + (idx % 2) * 0.25);
      this.scene.add(b.group);
      this.birds.push({
        group: b.group,
        leftWing: b.leftWing,
        rightWing: b.rightWing,
        speed,
        baseX: bx,
        baseY: by,
        baseZ: bz,
        phase: idx * 1.7,
      });
    });

    // 12. Fully 3D rigged storybook character with grounded soft foot shadow
    this.character = createCharacterRig();
    this.character.group.position.set(0, 0, -2.0);
    this.scene.add(this.character.group);

    // Richer grounded soft radial contact shadow directly beneath both shoes
    const csTex = createContactShadowTexture();
    this.contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.1, 0.85),
      new THREE.MeshBasicMaterial({
        map: csTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.88,
      })
    );
    this.contactShadow.rotation.x = -Math.PI / 2;
    this.contactShadow.position.set(0, 0.036, -2.0);
    this.scene.add(this.contactShadow);

    // Soft warm fill light so the 3D character reads clearly in any mood
    this.charFillLight = new THREE.PointLight('#fff1dc', 4.2, 9, 2);
    this.charFillLight.position.set(0.9, 2.7, 1.5);
    this.scene.add(this.charFillLight);

    this.charLanternLight = new THREE.PointLight('#ffd27d', 0, 8, 1.5);
    this.charLanternLight.position.set(0, 1.6, -1.6);
    this.scene.add(this.charLanternLight);

    // 13. Floating gentle drifting leaves / fireflies / rain
    const leafGeo = new THREE.PlaneGeometry(0.16, 0.08);
    const leafMat = new THREE.MeshBasicMaterial({
      color: '#f2cf4e',
      side: THREE.DoubleSide,
    });
    const leafCount = 9;
    this.leafMesh = new THREE.InstancedMesh(leafGeo, leafMat, leafCount);
    this.leafMesh.frustumCulled = false;
    const lRand = mulberry32(2026);
    for (let i = 0; i < leafCount; i++) {
      this.leafData.push({
        x: (lRand() - 0.5) * 6.0,
        z: 1.5 - lRand() * 14,
        speed: 0.3 + lRand() * 0.35,
        phase: lRand() * 10,
      });
    }
    this.scene.add(this.leafMesh);

    const ffCount = 26;
    const ffPos = new Float32Array(ffCount * 3);
    for (let i = 0; i < ffCount; i++) {
      ffPos[i * 3] = (lRand() - 0.5) * 12;
      ffPos[i * 3 + 1] = 0.6 + lRand() * 4.5;
      ffPos[i * 3 + 2] = 0.5 - lRand() * 20;
    }
    const ffGeo = new THREE.BufferGeometry();
    ffGeo.setAttribute('position', new THREE.BufferAttribute(ffPos, 3));
    this.fireflyPoints = new THREE.Points(
      ffGeo,
      new THREE.PointsMaterial({
        color: '#ffe86b',
        size: 0.24,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      })
    );
    this.fireflyPoints.visible = false;
    this.scene.add(this.fireflyPoints);

    const rainCount = 85;
    const rainPos = new Float32Array(rainCount * 6);
    for (let i = 0; i < rainCount; i++) {
      const rx = (lRand() - 0.5) * 10;
      const ry = lRand() * 8;
      const rz = 3 - lRand() * 18;
      rainPos[i * 6] = rx;
      rainPos[i * 6 + 1] = ry;
      rainPos[i * 6 + 2] = rz;
      rainPos[i * 6 + 3] = rx - 0.08;
      rainPos[i * 6 + 4] = ry - 0.48;
      rainPos[i * 6 + 5] = rz;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
    this.rainLines = new THREE.LineSegments(
      rainGeo,
      new THREE.LineBasicMaterial({ color: '#cce8ff', transparent: true, opacity: 0.52 })
    );
    this.rainLines.visible = false;
    this.scene.add(this.rainLines);

    this.applySceneEnvironment({
      id: 'init',
      title: '',
      narration: '',
      caption: '',
      durationSec: 4,
      background: 'village_farm',
      locationType: 'farm_village',
      timeOfDay: 'morning',
      weatherCondition: 'sunny',
      mood: 'peaceful',
      importantObjects: ['bahay kubo', 'mango tree', 'carabao'],
      expression: 'happy',
      pose: 'idle',
      prop: 'none',
      camera: 'zoom_in',
      weather: 'leaves',
      sfx: 'none',
    });

    // Precompile every material for the constant light setup off the main render
    // path, so scene changes/crossfades never stall on first-use shader compilation.
    this.prewarm();
  }

  private prewarmStarted = false;

  /**
   * Starts asynchronous shader compilation for all scene materials (Three.js
   * compileAsync + KHR_parallel_shader_compile). Safe to call more than once.
   */
  public prewarm(): void {
    if (this.prewarmStarted) return;
    this.prewarmStarted = true;
    try {
      const ready = this.renderer.compileAsync(this.scene, this.camera);
      if (ready && typeof ready.catch === 'function') ready.catch(() => {});
    } catch {
      // Parallel compile unsupported: materials compile lazily as before.
    }
  }

  private inferLocationType(sceneData: StoryScene): LocationType {
    if (sceneData.locationType) return sceneData.locationType;
    if (sceneData.background === 'town_market') return 'market_town';
    if (sceneData.background === 'hut_interior') return 'hut_home';
    return 'farm_village';
  }

  private applySceneEnvironment(sceneData: StoryScene) {
    const locType = this.inferLocationType(sceneData);
    const timeOfDay = sceneData.timeOfDay;
    const weatherCond = sceneData.weatherCondition;
    const mood = sceneData.mood;
    const objsKey = (sceneData.importantObjects || []).join('|').toLowerCase();
    const actsKey = (sceneData.visibleActions || []).join('|').toLowerCase();
    const envKey = `${sceneData.background}|${locType}|${sceneData.environment || ''}|${timeOfDay || ''}|${weatherCond || ''}|${mood || ''}|${objsKey}|${actsKey}`;
    if (this.activeEnvKey === envKey) return;
    this.activeEnvKey = envKey;

    const m = deriveAtmosphere(sceneData.background, timeOfDay, weatherCond, mood);

    this.skyMat.uniforms.uTop.value.set(m.skyTop);
    this.skyMat.uniforms.uMid.value.set(m.skyMid);
    this.skyMat.uniforms.uHorizon.value.set(m.skyHorizon);
    this.fog.color.set(m.fogColor);
    this.fog.near = m.fogNear;
    this.fog.far = m.fogFar;

    this.sunLight.color.set(m.sunColor);
    this.sunLight.intensity = m.sunIntensity;
    this.sunLight.position.set(m.sunPos[0], m.sunPos[1], m.sunPos[2]);

    this.hemiLight.color.set(m.hemiSky);
    this.hemiLight.groundColor.set(m.hemiGround);
    this.hemiLight.intensity = m.hemiIntensity;

    this.cloudTopMat.color.set(m.cloudTop);
    this.cloudBottomMat.color.set(m.cloudBottom);
    this.mtnNearMat.color.set(m.mtnNear);
    this.mtnMidMat.color.set(m.mtnMid);
    this.mtnFarMat.color.set(m.mtnFar);

    const isNightLike =
      sceneData.background === 'night_village' || timeOfDay === 'night' || timeOfDay === 'dusk';
    const isWarmLow =
      sceneData.background === 'sunset_farm' || timeOfDay === 'sunset' || timeOfDay === 'dawn';

    this.hutWindowMat.emissiveIntensity = m.hutGlow;
    this.hutLanternLight.position.set(-3.3, 2.7, -10.8);
    this.hutLanternLight.intensity = isNightLike ? 11 : isWarmLow ? 5.5 : 0;
    this.starPoints.visible = m.showStars;

    this.sunDiscMat.color.set(m.sunDiscColor);
    this.sunDiscMat.opacity = m.sunDiscOpacity;
    if (timeOfDay === 'sunset' || (!timeOfDay && sceneData.background === 'sunset_farm')) {
      this.sunDisc.position.set(-14, 13, -122);
    } else if (timeOfDay === 'dawn') {
      this.sunDisc.position.set(14, 13, -122);
    } else if (isNightLike) {
      this.sunDisc.position.set(-20, 42, -126);
    } else {
      this.sunDisc.position.set(20, 36, -126);
    }
    this.sunDisc.scale.setScalar(isNightLike ? 34 : isWarmLow ? 54 : 40);
    this.skyMat.uniforms.uSunDir.value.copy(this.sunDisc.position).normalize();
    this.skyMat.uniforms.uGlowColor.value.set(m.sunDiscColor);
    this.skyMat.uniforms.uGlowStrength.value = m.skyGlow;

    // Match key objects and actions across English, Filipino/Tagalog, and Taglish keywords
    const mentions = `${objsKey} ${actsKey} ${sceneData.location || ''}`.toLowerCase();
    const has = (re: RegExp) => re.test(mentions);

    const isFarm = locType === 'farm_village';
    const isMarket = locType === 'market_town';
    const isCity = locType === 'city_street';
    const isHut = locType === 'hut_home';
    const isForest = locType === 'forest';
    const isWater = locType === 'coastal_beach' || locType === 'riverbank';
    const isMeadow = locType === 'meadow';
    const isMountain = locType === 'mountain_trail';

    // Dedicated script-driven environments: town palengke and tilled farm field.
    const envKind = sceneData.environment;
    const isWalkHomeEnv = envKind === 'walk_home';
    const isPalengke =
      envKind === 'palengke' || (envKind === undefined && (isMarket || sceneData.background === 'town_market'));
    const isField = envKind === 'farm_field' && !isPalengke;

    this.riceInstanced.visible = !isPalengke && !isField && (isFarm || isHut || isMeadow);
    this.bundGroup.visible = !isPalengke && !isField && isFarm;
    this.grassInstanced.visible = !isCity && !isPalengke && !isField;
    this.villageDecorGroup.visible = !isCity && !isPalengke && !isField;
    this.pathFlowers.visible = !isCity && !isPalengke && !isField;
    this.pathFlowerStems.visible = !isCity && !isPalengke && !isField;
    this.fenceGroup.visible = !isPalengke && !isField && (isFarm || isHut || isMeadow);
    this.dirtPath.visible = !isPalengke && !isField;
    this.pebbleMesh.visible = !isPalengke && !isField;
    this.fieldGroup.visible = isField;
    if (isPalengke) {
      this.hutGroup.visible = false;
    } else if (isField) {
      this.hutGroup.visible = true;
    } else {
      this.hutGroup.visible =
        isFarm || isHut || isMeadow || locType === 'riverbank' || has(/hut|kubo|house|cottage|bahay|home|uwi|tulog|pahinga/);
    }
    this.hutGroup.position.set(isHut && !isField ? -3.4 : -4.35, 0, isHut && !isField ? -10.8 : -12.6);

    this.tropicalTreesGroup.visible = !isCity && !isPalengke;
    this.marketGroup.visible = isPalengke;
    this.cityGroup.visible = isCity && !isPalengke;
    this.cityWindowMats.forEach((wm) => {
      wm.emissiveIntensity = isNightLike ? 1.55 : isWarmLow ? 0.9 : 0.25;
    });
    this.forestGroup.visible = !isPalengke && !isField && (isForest || isMountain);
    this.waterGroup.visible =
      !isPalengke && !isField && (isWater || has(/beach|ocean|sea|river|lake|ilog|dagat|sapa|shore|dalampasigan|fish|isda/));
    this.boatGroup.visible =
      !isPalengke && !isField && (isWater || has(/boat|bangka|canoe|ship|sail|sagwan|nangingisda/));
    this.carabaoRig.group.visible = isField || (!isPalengke && (isFarm || has(/carabao|kalabaw|buffalo|cow|baka|palay|araro|bukid/)));

    this.campfireRig.group.visible = !isPalengke && has(/campfire|fire|apoy|siga|bonfire|luto|cook|ihaw/);
    // The light lives at the scene root, so explicitly darken it whenever its prop hides.
    if (!this.campfireRig.group.visible) this.campfireRig.light.intensity = 0;
    this.wellGroup.visible = !isPalengke && has(/well|balon|spring|igib|tubig/);
    this.treasureRig.group.visible =
      !isPalengke &&
      has(/treasure|chest|gold|coin|ginto|kayamanan|barya|box|brass|perlas|pearl|baul/);
    this.goodsBasketRig.group.visible =
      !isPalengke &&
      has(/basket|kaing|crate|bayong|mango|mangga|fruit|prutas|paninda|goods|bread|tinapay|harvest|ani/);
    this.flowersGroup.visible =
      !isPalengke && (isMeadow || has(/flower|bulaklak|garden|hardin|blossom|halaman/));
    this.lanternPostRig.group.visible =
      !isPalengke && (isNightLike || isWarmLow || has(/lantern|lamp|parol|lampara|ilaw|gasera/));
    // Root-level light: zero it when hidden; render() sets the live intensity later.
    this.lanternPostRig.light.intensity = 0;

    // Dedicated walk-home lane: show only the village road, lit houses, lamps & trees.
    if (isWalkHomeEnv) {
      this.riceInstanced.visible = false;
      this.bundGroup.visible = false;
      this.grassInstanced.visible = false;
      this.villageDecorGroup.visible = false;
      this.pathFlowers.visible = false;
      this.pathFlowerStems.visible = false;
      this.fenceGroup.visible = false;
      this.dirtPath.visible = false;
      this.pebbleMesh.visible = false;
      this.fieldGroup.visible = false;
      this.hutGroup.visible = false;
      this.tropicalTreesGroup.visible = false;
      this.marketGroup.visible = false;
      this.cityGroup.visible = false;
      this.forestGroup.visible = false;
      this.waterGroup.visible = false;
      this.boatGroup.visible = false;
      this.carabaoRig.group.visible = false;
      this.campfireRig.group.visible = false;
      this.campfireRig.light.intensity = 0;
      this.wellGroup.visible = false;
      this.treasureRig.group.visible = false;
      this.goodsBasketRig.group.visible = false;
      this.flowersGroup.visible = false;
      this.lanternPostRig.group.visible = false;
      this.lanternPostRig.light.intensity = 0;
      for (const b of this.buyers) b.group.visible = false;
      if (this.heroStall) this.heroStall.group.visible = false;
      if (this.purchaseBag) this.purchaseBag.group.visible = false;
      if (this.payCoin) this.payCoin.mesh.visible = false;
      // Buildings stay hidden for the handful of frames before render() places them.
      // (No per-frame group toggling needed: render() sets the live values below.)

      const isDusk = timeOfDay === 'dusk';
      const windowGlow = isDusk ? 1.6 : isNightLike ? 1.85 : isWarmLow ? 0.95 : 0.2;
      this.walkHomeWindowMats.forEach((wm) => {
        wm.emissiveIntensity = windowGlow;
      });
      this.walkHomeWindowGlowMat.opacity = isNightLike ? (isDusk ? 0.18 : 0.22) : isWarmLow ? 0.16 : 0.05;
      this.walkHomeLampBulbMat.emissiveIntensity = isDusk ? 1.7 : isNightLike ? 2.1 : isWarmLow ? 1.2 : 0.12;
      this.walkHomeLampGlowMat.opacity = isNightLike ? (isDusk ? 0.34 : 0.46) : isWarmLow ? 0.24 : 0.04;
      // Re-purpose the existing hut porch light as the warm lantern by his own door.
      this.hutLanternLight.position.set(1.62, 3.0, -14.45);
      this.hutLanternLight.intensity = isNightLike ? 6.0 : isWarmLow ? 3.8 : 0;
      // Brighter star points on the night walk so the sky reads clearly.
      (this.starPoints.material as THREE.PointsMaterial).size = isNightLike ? 3.3 : 2.1;
    } else {
      (this.starPoints.material as THREE.PointsMaterial).size = 2.1;
      this.starPoints.rotation.y = 0;
    }
    this.walkHomeGroup.visible = isWalkHomeEnv;

    // Subtle ground & path tinting so beaches, towns, cities, forests feel distinct
    if (locType === 'coastal_beach' && !isPalengke && !isField) {
      this.groundMat.color.set('#f0d8a8');
      this.pathMat.color.set('#f5e5c4');
    } else if (isPalengke || (isCity && !isField)) {
      this.groundMat.color.set('#c9bfae');
      this.pathMat.color.set('#d4ccc1');
    } else if (isForest && !isPalengke && !isField) {
      this.groundMat.color.set('#7aa368');
      this.pathMat.color.set('#bda886');
    } else if (isMountain && !isPalengke && !isField) {
      this.groundMat.color.set('#89a87d');
      this.pathMat.color.set('#c4b49c');
    } else {
      // Exact untinted default for rural Filipino farm village
      this.groundMat.color.set('#ffffff');
      this.pathMat.color.set('#ffffff');
    }
  }

  /**
   * Resizes the WebGL drawing buffer while keeping the exact 720×1280 camera
   * layout (same aspect, same projection). Scale 1.5 -> 1080×1920 for export.
   */
  public setRenderScale(scale: number): void {
    const safeScale = Math.max(0.5, Math.min(3, scale));
    if (Math.abs(safeScale - this.renderScale) < 1e-6) return;
    this.renderScale = safeScale;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(
      Math.round(THREE_WIDTH * safeScale),
      Math.round(THREE_HEIGHT * safeScale),
      false
    );
  }

  /** Animates the single active buyer plus the coin / purchase-bag handoff. */
  private updateMarketBuyers(
    stage: MarketStageState,
    time: number,
    vendorX: number,
    vendorZ: number,
    _vendorLocalZ: number
  ): void {
    if (this.purchaseBag) this.purchaseBag.group.visible = false;
    if (this.payCoin) this.payCoin.mesh.visible = false;
    for (let i = 0; i < this.buyers.length; i++) {
      if (i !== stage.saleIndex || !stage.buyerVisible) this.buyers[i].group.visible = false;
    }
    if (!stage.buyerVisible || stage.saleIndex < 0) return;
    const buyer = this.buyers[stage.saleIndex % this.buyers.length];
    if (!buyer) return;

    const BX = 0.57;
    const BZ = -0.95;
    const ENTER_X = 2.35;
    const EXIT_X = 2.5;
    const FACE_VENDOR = -2.5;
    const BUYER_SCALE = 0.94;
    const t = Math.max(0, Math.min(3, stage.buyerT));
    const WALK_IN = 0.95;
    const TURN1 = 1.12;
    const DEAL_END = 1.95;
    const TURN2 = 2.1;

    let x = BX;
    let yaw = Math.PI / 2;
    let walking = false;
    let walkPhase = 0;
    let reachR = 0;
    let reachL = 0;
    if (t < WALK_IN) {
      const p = t / WALK_IN;
      const e = 1 - Math.pow(1 - p, 3);
      x = ENTER_X + (BX - ENTER_X) * e;
      yaw = -Math.PI / 2;
      walking = true;
      walkPhase = t * 9.5;
    } else if (t < TURN1) {
      const p = smooth01((t - WALK_IN) / (TURN1 - WALK_IN));
      yaw = -Math.PI / 2 + (FACE_VENDOR + Math.PI / 2) * p;
    } else if (t < DEAL_END) {
      yaw = FACE_VENDOR;
      reachR = bump(t, 0.68, 0.9, 1.12, 1.36);
      reachL = bump(t, 1.15, 1.38, 1.7, 1.95);
    } else if (t < TURN2) {
      const p = smooth01((t - DEAL_END) / (TURN2 - DEAL_END));
      yaw = FACE_VENDOR + (Math.PI / 2 - FACE_VENDOR) * p;
    } else {
      const p = (t - TURN2) / (3 - TURN2);
      x = BX + (EXIT_X - BX) * p * p;
      yaw = Math.PI / 2;
      walking = true;
      walkPhase = (t - TURN2) * 9.5;
    }
    const carry = t >= 1.3;

    buyer.group.visible = true;
    buyer.group.position.set(x, walking ? Math.abs(Math.sin(walkPhase)) * 0.015 : 0, BZ);
    buyer.group.rotation.y = yaw;
    buyer.update({ time, walking, walkPhase, reachR, reachL, carry });

    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    // Local buyer-space point -> world (lightweight rig scaled by BUYER_SCALE).
    const buyerPoint = (lx: number, ly: number, lz: number): [number, number, number] => [
      x + (lx * cosY + lz * sinY) * BUYER_SCALE,
      ly * BUYER_SCALE,
      BZ + (-lx * sinY + lz * cosY) * BUYER_SCALE,
    ];
    const buyerLeftHand = () => buyerPoint(-0.27, 1.34, 0.5);
    const buyerRightHand = () => buyerPoint(0.27, 1.34, 0.5);

    // Vendor hand world points (vendor faces the camera behind the counter).
    const camX = this.camera.position.x;
    const camZ = this.camera.position.z;
    const vRy = Math.atan2(camX - vendorX, camZ - vendorZ);
    const vSin = Math.sin(vRy);
    const vCos = Math.cos(vRy);
    const vendorHand = (lx: number, ly: number, lz: number): [number, number, number] => [
      vendorX + lx * vCos + lz * vSin,
      0.95 + ly,
      vendorZ + lz * vCos - lx * vSin,
    ];
    const vendorRightHand = () => vendorHand(0.5, 0.36, 0.62);
    const vendorLeftHand = () => vendorHand(-0.12, 0.36, 0.62);

    // ---- Purchase bag: handed over during [1.15, 1.55], then carried away.
    if (this.purchaseBag && t >= 1.15) {
      const from = vendorRightHand();
      const to = buyerLeftHand();
      const hp = smooth01((t - 1.15) / 0.4);
      const arc = Math.sin(hp * Math.PI) * 0.05;
      const bg = this.purchaseBag.group;
      bg.visible = true;
      bg.position.set(
        from[0] + (to[0] - from[0]) * hp,
        from[1] + (to[1] - from[1]) * hp + arc,
        from[2] + (to[2] - from[2]) * hp
      );
      bg.rotation.set(0, yaw + 0.25, walking ? Math.sin(walkPhase) * 0.07 : 0.03);
      const bs = 0.9;
      bg.scale.setScalar(bs);
    }

    // ---- Payment coin: buyer hand -> vendor left hand -> coin box.
    if (this.payCoin && t >= 0.68 && t < 1.5) {
      const coin = this.payCoin.mesh;
      coin.visible = true;
      let px: number, py: number, pz: number, sc = 1;
      if (t < 1.0) {
        const a = buyerRightHand();
        const b = vendorLeftHand();
        const p = smooth01((t - 0.68) / 0.32);
        px = a[0] + (b[0] - a[0]) * p;
        py = a[1] + (b[1] - a[1]) * p + Math.sin(p * Math.PI) * 0.09;
        pz = a[2] + (b[2] - a[2]) * p;
      } else if (t < 1.25) {
        const b = vendorLeftHand();
        px = b[0];
        py = b[1];
        pz = b[2];
      } else {
        const b = vendorLeftHand();
        const p = smooth01((t - 1.25) / 0.25);
        px = b[0] + (0.33 - b[0]) * p;
        py = b[1] + (1.25 - b[1]) * p;
        pz = b[2] + (-1.42 - b[2]) * p;
        sc = 1 - p * 0.75;
      }
      coin.position.set(px, py, pz);
      coin.rotation.set(Math.PI / 2, 0, (t - 0.68) * 6.5);
      coin.scale.setScalar(sc);
    }
  }

  public render(
    sceneData: StoryScene,
    style: CharacterStyle,
    globalTime: number,
    sceneProgress: number,
    audioLevel: number,
    animState?: WorldAnimState
  ): HTMLCanvasElement {
    this.applySceneEnvironment(sceneData);
    this.windUniforms.uTime.value = globalTime;

    const basketFill = Math.max(0, Math.min(1, animState?.basketFill ?? 1));
    const lanternLevel = Math.max(0, Math.min(1, animState?.lanternLevel ?? 1));
    const campfireLevel = Math.max(0, Math.min(1, animState?.campfireLevel ?? 1));
    const chestOpen = Math.max(0, Math.min(1, animState?.chestOpen ?? 0));
    const chestCoinsFill = Math.max(0, Math.min(1, animState?.chestCoinsFill ?? 1));
    const flowerBloom = Math.max(0, Math.min(1, animState?.flowerBloom ?? 1));

    const walk = animState?.walkHome ?? null;
    const isWalkHome = Boolean(walk) && sceneData.environment === 'walk_home';
    const stage = animState?.marketStage ?? null;
    const isStaged = Boolean(stage) && !isWalkHome;
    const heroStallX = 0;
    const heroStallZ = 0;
    const VENDOR_X = heroStallX - 0.3;
    const VENDOR_Z = heroStallZ - 2.5;
    const VENDOR_LOCAL_Z = -2.5;
    const walkTravelSec = isWalkHome && walk ? Math.max(0.2, walk.travelSec) : 1;
    const walkProgress = isWalkHome && walk ? clamp01(walk.progress) : 1;

    // 1. Character placement (pose + expression are updated after the camera moves)
    const charX = isWalkHome ? 0 : isStaged ? VENDOR_X : (sceneData.characterX ?? 0) * 3.0;
    const charZ = isWalkHome
      ? WALK_STOP_Z + WALK_SPEED * walkTravelSec * (1 - walkProgress)
      : isStaged
        ? VENDOR_Z
        : -2.0;
    const charScale = isWalkHome
      ? 0.76 * (sceneData.characterScale ?? 1.0)
      : isStaged
        ? 1.0
        : (sceneData.characterScale ?? 1.0);
    this.contactShadow.position.set(charX, 0.036, charZ);
    this.contactShadow.scale.setScalar(charScale);
    this.contactShadow.visible = !isStaged;
    this.charLanternLight.position.set(charX - 0.35, 1.5, -1.65);
    this.charLanternLight.intensity = sceneData.prop === 'lantern' ? 6.0 * lanternLevel : 0;

    // 1b. Apply animated story object transitions (fill/empty, open/close, dim/bright, appear/disappear)
    const isPalengkeEnv =
      sceneData.environment === 'palengke' ||
      (sceneData.environment === undefined &&
        (sceneData.locationType === 'market_town' || sceneData.background === 'town_market'));
    const showBasket =
      !isWalkHome &&
      !isStaged &&
      !isPalengkeEnv &&
      (Boolean(animState?.showGoodsBasket) || this.goodsBasketRig.group.visible);
    const basketScale = Math.max(0.001, animState?.basketAppear ?? 1);
    this.goodsBasketRig.group.visible = showBasket && basketScale > 0.02;
    if (this.goodsBasketRig.group.visible) {
      this.goodsBasketRig.group.scale.setScalar(basketScale);
      if (animState?.basketItemColor) {
        this.goodsBasketRig.itemMat.color.set(animState.basketItemColor);
      }
      const totalItems = this.goodsBasketRig.items.length;
      for (let i = 0; i < totalItems; i++) {
        const it = this.goodsBasketRig.items[i];
        // Pop top items out first as basketFill goes from 1 -> 0
        const idxFromTop = totalItems - 1 - i;
        const segStart = idxFromTop / totalItems;
        const segEnd = (idxFromTop + 1) / totalItems;
        const t = Math.max(0, Math.min(1, (basketFill - segStart) / (segEnd - segStart)));
        it.mesh.visible = t > 0.03;
        it.mesh.scale.setScalar(Math.max(0.001, t));
        it.mesh.position.y = it.baseY - (1 - t) * 0.14;
      }
    }

    if (this.marketGroup.visible && this.marketStallFruits.length > 0) {
      const mTotal = this.marketStallFruits.length;
      for (let i = 0; i < mTotal; i++) {
        const f = this.marketStallFruits[i];
        if (isStaged) {
          // Background stalls stay stocked; only the vendor's own display empties.
          f.visible = true;
          f.scale.setScalar(1);
          continue;
        }
        const phase = (i % 4) / 4;
        const t = Math.max(0, Math.min(1, (basketFill - phase * 0.72) / 0.28));
        f.visible = t > 0.04;
        f.scale.setScalar(Math.max(0.001, t));
      }
    }

    // 1c. Hero market stall + sequential buyer staging
    if (isStaged && stage) {
      if (!this.heroStall || this.heroStallGoodsColor !== stage.goodsColor) {
        if (this.heroStall) {
          this.heroStallAnchor.remove(this.heroStall.group);
          this.heroStall.dispose();
        }
        this.heroStall = buildHeroStall(stage.goodsColor);
        this.heroStallGoodsColor = stage.goodsColor;
        this.heroStallAnchor.add(this.heroStall.group);
      }
      if (!this.purchaseBag || this.purchaseBagColor !== stage.goodsColor) {
        if (this.purchaseBag) {
          this.scene.remove(this.purchaseBag.group);
          this.purchaseBag.dispose();
        }
        this.purchaseBag = buildPurchaseBag(stage.goodsColor);
        this.purchaseBagColor = stage.goodsColor;
        this.scene.add(this.purchaseBag.group);
      }
      this.heroStall.group.visible = true;
      this.heroStall.goodsGroups.forEach((pile, g) => {
        const remain = clamp01(stage.displayFill * 3 - g);
        pile.visible = remain > 0.03;
        const sc = 0.02 + 0.98 * remain;
        pile.scale.setScalar(sc);
        pile.position.y = 1.14 - (1 - remain) * 0.05;
      });
    } else {
      if (this.heroStall) this.heroStall.group.visible = false;
      if (this.purchaseBag) this.purchaseBag.group.visible = false;
      if (this.payCoin) this.payCoin.mesh.visible = false;
      for (const b of this.buyers) b.group.visible = false;
    }

    const treasureScale = Math.max(0.001, animState?.treasureAppear ?? 1);
    if (this.treasureRig.group.visible || (animState && animState.treasureAppear > 0.02 && chestOpen > 0.01)) {
      this.treasureRig.group.scale.setScalar(treasureScale);
      this.treasureRig.lidPivot.rotation.x = -chestOpen * Math.PI * 0.62;
      this.treasureRig.coinsGroup.visible = chestCoinsFill > 0.04;
      this.treasureRig.coinsGroup.scale.set(1, Math.max(0.05, chestCoinsFill), 1);
    }

    if (this.wellGroup.visible && animState) {
      this.wellGroup.scale.setScalar(Math.max(0.001, animState.wellAppear));
    }
    if (this.boatGroup.visible && animState) {
      this.boatGroup.scale.setScalar(Math.max(0.001, animState.boatAppear));
    }
    if (this.flowersGroup.visible) {
      const fScale = Math.max(0.05, flowerBloom * (animState?.flowersAppear ?? 1));
      this.flowersGroup.scale.set(1, fScale, 1);
    }
    if (this.lanternPostRig.group.visible) {
      const isNightLikeNow =
        sceneData.background === 'night_village' ||
        sceneData.timeOfDay === 'night' ||
        sceneData.timeOfDay === 'dusk';
      this.lanternPostRig.group.scale.setScalar(Math.max(0.001, animState?.lanternPostAppear ?? 1));
      this.lanternPostRig.light.intensity =
        (isNightLikeNow ? 9 : 4.5) * lanternLevel;
      this.lanternPostRig.bulbMat.color.set(
        lanternLevel > 0.35 ? '#ffe38a' : '#6f6a5c'
      );
    }

    // 2. Slow camera push-in (or medium vendor/counter/buyer framing when staged)
    const ease = 0.5 - 0.5 * Math.cos(sceneProgress * Math.PI);
    let camX = 0;
    let camY = 2.22;
    let camZ = 6.2 - ease * 1.4;
    let lookX = 0;
    let lookY = 1.65;
    let lookZ = -14;
    if (isStaged) {
      // Portrait medium shot: vendor (waist-up) + counter + buyer, smooth slow push-in.
      camX = 0.02;
      camY = 2.12;
      camZ = 3.05 - ease * 0.5;
      lookX = 0.04;
      lookY = 1.86;
      lookZ = -2.2;
    } else {
      switch (sceneData.camera) {
        case 'zoom_in':
          camZ = 6.45 - ease * 1.7;
          break;
        case 'zoom_out':
          camZ = 4.65 + ease * 1.8;
          break;
        case 'pan_left':
          camZ = 5.95 - ease * 0.85;
          camX = 0.6 - ease * 1.2;
          lookX = -0.22;
          break;
        case 'pan_right':
          camZ = 5.95 - ease * 0.85;
          camX = -0.6 + ease * 1.2;
          lookX = 0.22;
          break;
        case 'static':
          camZ = 5.75 - ease * 0.5;
          break;
      }
    }

    // 2a-walk. Walk-home camera: side-follow -> smoothly swing behind as he
    // nears home -> settle into a warm hero view at his door with his own home
    // rising behind him.
    const isNightNow =
      sceneData.background === 'night_village' ||
      sceneData.timeOfDay === 'night' ||
      sceneData.timeOfDay === 'dusk';
    let walkArriveBlend = 0;
    let walkPivot = 0;
    if (isWalkHome && walk) {
      const prog = walkProgress;
      const behind = smooth01((prog - 0.36) / 0.32);
      // Side follow: profile view from just inside the fence on his lantern side,
      // a touch ahead so his face, lantern and empty bayong all read.
      const sideX = 3.55;
      const sideY = 1.55;
      const sideZ = -1.05;
      // Behind follow: low over the lane, own home framed at the end of the road.
      const bX = 0.55;
      const bY = 2.3;
      const bZ = 5.6;
      let ox = sideX * Math.cos((behind * Math.PI) / 2) + bX * Math.sin((behind * Math.PI) / 2);
      let oy = sideY + (bY - sideY) * behind;
      let oz = sideZ + (bZ - sideZ) * behind;
      let lx = -0.1 * behind;
      let ly = 1.0 + (1.35 - 1.0) * behind;
      let lz = -0.25 + (-2.0 + 0.25) * behind;

      if (walk.mode === 'arrive') {
        const orbitDur = Math.max(0.65, Math.min(0.9, walk.arrivalDur - 0.6));
        walkArriveBlend = smooth01(clamp01(walk.arrivalT / orbitDur));
        // Hero view: in the lane at eye level, slightly to his lantern side, so he
        // turns to a lit three-quarter smile with his own home rising behind him.
        const hX = 0.85;
        const hY = 1.85;
        const hZ = 4.35;
        ox = bX + (hX - bX) * walkArriveBlend;
        oy = bY + (hY - bY) * walkArriveBlend;
        oz = bZ + (hZ - bZ) * walkArriveBlend;
        lx = -0.1 + (0.3 + 0.1) * walkArriveBlend;
        ly = 1.35 + (1.62 - 1.35) * walkArriveBlend;
        lz = -2.0 + 2.0 * walkArriveBlend;
        // He reaches the door, then turns around toward the camera and smiles.
        walkPivot = smooth01(clamp01((walk.arrivalT - 0.04) / 0.58));
      }
      camX = charX + ox;
      camY = oy;
      camZ = charZ + oz;
      lookX = charX + lx;
      lookY = ly;
      lookZ = charZ + lz;
    }
    const targetFov = isWalkHome ? 54 : 45;
    if (this.camera.fov !== targetFov) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }

    this.camera.position.set(camX, camY, camZ);
    this._lookTarget.set(lookX, lookY, lookZ);
    this.camera.lookAt(this._lookTarget);

    // Night walk-home keeps the moon framed in the upper sky (camera-relative so
    // the side, behind and arrival views all keep it above the roofs) and gently
    // turns the star dome with the camera so no view stares at an empty sky.
    if (isWalkHome && isNightNow) {
      const fwd = this.camera.getWorldDirection(this._lookTarget);
      const right = new THREE.Vector3().crossVectors(fwd, this.camera.up).normalize();
      const up = new THREE.Vector3().crossVectors(right, fwd).normalize();
      this.sunDisc.position
        .copy(this.camera.position)
        .addScaledVector(fwd, 128)
        .addScaledVector(right, 29)
        .addScaledVector(up, 51);
      this.sunDisc.scale.setScalar(14);
      const moonDir = this._moonDir.copy(this.sunDisc.position).sub(this.camera.position).normalize();
      this.skyMat.uniforms.uSunDir.value.copy(moonDir);
      this.starPoints.rotation.y = Math.atan2(-fwd.x, -fwd.z);
    }

    // 2b. Turn the 3D character toward the camera and animate pose, face, props
    const walkHop =
      isWalkHome && walk?.mode === 'arrive'
        ? 0.03 * Math.sin(Math.PI * clamp01((walk.arrivalT - 0.04) / 0.58))
        : 0;
    this.character.group.position.set(charX, walkHop, charZ);
    this.character.group.scale.setScalar(charScale);
    if (isStaged) {
      // Vendor faces the camera straight on behind his counter.
      this.character.group.rotation.y = Math.atan2(
        this.camera.position.x - VENDOR_X,
        this.camera.position.z - VENDOR_Z
      );
    } else if (isWalkHome) {
      // Face the direction of travel (-Z); at the door he turns to the camera and beams.
      this.character.group.rotation.y = Math.PI + (0.58 - Math.PI) * walkPivot;
    } else {
      this.character.group.rotation.y = Math.atan2(
        this.camera.position.x - charX,
        this.camera.position.z + 2.0
      );
    }
    const walkArrivalT = isWalkHome && walk ? walk.arrivalT : 0;
    const walkInArrival = isWalkHome && walk?.mode === 'arrive';
    this.character.update(sceneData, style, globalTime, audioLevel, {
      basketFill,
      basketItemColor: animState?.basketItemColor || '#ffa826',
      lanternGlow: lanternLevel,
      vendorMode: isStaged,
      vendorReachRight: stage?.vendorReachRight ?? 0,
      vendorReachLeft: stage?.vendorReachLeft ?? 0,
      walkHome: isWalkHome,
      walkPhase: isWalkHome && walk ? walk.phase : 0,
      walkArrive: walkInArrival ? clamp01(walkArrivalT / 0.32) : 0,
      faceExpression:
        walkInArrival && walkArrivalT > 0.12
          ? ((walk?.expression || 'happy') as CharacterExpression)
          : undefined,
    });
    if (isWalkHome) {
      // Fill light rides between camera and boy (front while walking, camera side at the door).
      this.charFillLight.position.set(
        charX + 0.95 + 0.25 * walkPivot,
        2.25 + 0.15 * walkPivot,
        charZ - 1.35 + 3.75 * walkPivot
      );
      this.charFillLight.intensity = isNightNow ? 4.2 : 3.8;
      // Lantern light follows the swinging lantern in his left hand.
      const walkYaw = Math.PI + (0.58 - Math.PI) * walkPivot;
      const hxL = -0.5;
      const hzL = 0.27;
      this.charLanternLight.position.set(
        charX + (hxL * Math.cos(walkYaw) + hzL * Math.sin(walkYaw)) * 0.76,
        0.68,
        charZ + (-hxL * Math.sin(walkYaw) + hzL * Math.cos(walkYaw)) * 0.76
      );
      this.charLanternLight.intensity = (isNightNow ? 2.8 : 2.0) * lanternLevel;
    } else if (isStaged) {
      this.charFillLight.position.set(0.3, 2.45, 0.9);
      this.charFillLight.intensity = 5.0;
      this.charLanternLight.position.set(charX - 0.35, 1.5, -1.65);
      this.charLanternLight.intensity = sceneData.prop === 'lantern' ? 6.0 * lanternLevel : 0;
    } else {
      this.charFillLight.position.set(charX + 0.9, 2.65, 1.5);
      this.charFillLight.intensity = isNightNow ? 3.4 : 4.2;
      this.charLanternLight.position.set(charX - 0.35, 1.5, -1.65);
      this.charLanternLight.intensity = sceneData.prop === 'lantern' ? 6.0 * lanternLevel : 0;
    }

    // 2c. Buyer walk-up / pay / receive / walk-away + goods bag & coin handoff
    if (isStaged && stage) {
      this.updateMarketBuyers(stage, globalTime, VENDOR_X, VENDOR_Z, VENDOR_LOCAL_Z);
    }
    void heroStallX;

    // 3. Drifting clouds
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      c.group.position.x = ((c.baseX + globalTime * c.speed + 46) % 92) - 46;
    }

    // 4. Gently swaying mango tree canopies, banana plants & coconut palms
    for (let i = 0; i < this.swayingCanopies.length; i++) {
      this.swayingCanopies[i].rotation.z = Math.sin(globalTime * 1.25 + i * 1.1) * 0.025;
      this.swayingCanopies[i].rotation.x = Math.cos(globalTime * 0.9 + i * 0.7) * 0.015;
    }
    for (let i = 0; i < this.swayingPlants.length; i++) {
      this.swayingPlants[i].rotation.z = Math.sin(globalTime * 1.45 + i * 0.85) * 0.028;
    }

    // 5. Peaceful carabao gentle head bob & tail swish
    this.carabaoRig.head.rotation.z = -0.18 + Math.sin(globalTime * 0.85) * 0.14;
    this.carabaoRig.tail.rotation.x = Math.sin(globalTime * 2.8) * 0.22;

    // 6. Distant soaring birds flapping up and down gracefully (hide in night/rain/storm)
    const hideBirds =
      sceneData.timeOfDay === 'night' ||
      sceneData.background === 'night_village' ||
      sceneData.weatherCondition === 'rainy' ||
      sceneData.weatherCondition === 'stormy';
    for (let i = 0; i < this.birds.length; i++) {
      const b = this.birds[i];
      b.group.visible = !hideBirds;
      if (hideBirds) continue;
      const wrappedX = ((b.baseX + globalTime * b.speed + 36) % 72) - 36;
      const flap = Math.sin(globalTime * 7.2 + b.phase) * 0.55;
      b.group.position.set(
        wrappedX,
        b.baseY + Math.sin(globalTime * 1.1 + b.phase) * 0.7,
        b.baseZ
      );
      b.leftWing.rotation.z = -flap;
      b.rightWing.rotation.z = flap;
    }

    // 6a. Pecking chickens, bobbing ducks & fluttering butterflies along the lane
    if (this.villageDecorGroup.visible) {
      for (let i = 0; i < this.critters.length; i++) {
        const c = this.critters[i];
        const t = globalTime * (c.kind === 'chicken' ? 2.6 : 1.8) + c.phase;
        const peck = Math.pow(Math.max(0, Math.sin(t)), 3);
        c.head.rotation.x = 0.1 + peck * (c.kind === 'chicken' ? 0.95 : 0.55);
        c.group.position.y = c.baseY + Math.abs(Math.sin(t * 0.5)) * 0.012;
        c.group.rotation.z = Math.sin(t * 0.6) * 0.035;
      }
    }
    const hideButterflies =
      !this.villageDecorGroup.visible ||
      isNightNow ||
      sceneData.timeOfDay === 'dusk' ||
      sceneData.weatherCondition === 'rainy' ||
      sceneData.weatherCondition === 'stormy';
    for (let i = 0; i < this.butterflies.length; i++) {
      const bf = this.butterflies[i];
      bf.group.visible = !hideButterflies;
      if (hideButterflies) continue;
      const ph = bf.phase;
      bf.group.position.set(
        bf.base.x + Math.sin(globalTime * 1.35 + ph) * 0.36 + Math.sin(globalTime * 2.3 + ph * 2) * 0.07,
        bf.base.y + Math.sin(globalTime * 2.1 + ph * 1.3) * 0.14 + Math.cos(globalTime * 0.9 + ph) * 0.06,
        bf.base.z + Math.cos(globalTime * 1.1 + ph) * 0.34
      );
      const flap = 0.5 + Math.sin(globalTime * 16 + ph * 3) * 0.5;
      bf.left.rotation.y = 0.3 + flap * 0.95;
      bf.right.rotation.y = -0.3 - flap * 0.95;
      bf.group.rotation.z = Math.sin(globalTime * 1.6 + ph) * 0.25;
      bf.group.rotation.y = Math.sin(globalTime * 0.8 + ph) * 0.4;
    }

    // 6b. Animate dynamic water shimmer & campfire flicker
    if (this.waterGroup.visible) {
      this.waterMesh.position.y = 0.06 + Math.sin(globalTime * 1.6) * 0.03;
    }
    if (this.campfireRig.group.visible) {
      const cfScale = Math.max(0.001, animState?.campfireAppear ?? 1);
      this.campfireRig.group.scale.setScalar(cfScale);
      const lvl = Math.max(0.05, campfireLevel);
      const flicker = (0.92 + Math.sin(globalTime * 14) * 0.14) * lvl;
      this.campfireRig.flameOuter.visible = campfireLevel > 0.04;
      this.campfireRig.flameInner.visible = campfireLevel > 0.04;
      this.campfireRig.flameOuter.scale.set(0.5 + 0.5 * lvl, flicker, 0.5 + 0.5 * lvl);
      this.campfireRig.flameInner.scale.set(
        0.5 + 0.5 * lvl,
        (0.9 + Math.cos(globalTime * 18) * 0.16) * lvl,
        0.5 + 0.5 * lvl
      );
      const isNightFire =
        sceneData.background === 'night_village' ||
        sceneData.timeOfDay === 'night' ||
        sceneData.timeOfDay === 'dusk';
      this.campfireRig.light.intensity = (isNightFire ? 12 : 5) * campfireLevel;
    } else {
      this.campfireRig.light.intensity = 0;
    }

    // 7. Gentle floating leaves, fireflies, rain
    const showLeaves =
      sceneData.weather === 'leaves' ||
      sceneData.weather === 'sunbeams' ||
      sceneData.weatherCondition === 'breezy';
    this.leafMesh.visible = showLeaves;
    if (showLeaves) {
      for (let i = 0; i < this.leafData.length; i++) {
        const l = this.leafData[i];
        const cycle = (globalTime * l.speed * 0.22 + l.phase) % 1;
        const ly = 5.8 - cycle * 6.0;
        const lx = l.x + Math.sin(globalTime * 1.8 + l.phase) * 0.58;
        this._dummy.position.set(lx, ly, l.z);
        this._dummy.rotation.set(
          globalTime * 1.8 + l.phase,
          globalTime * 1.4,
          Math.sin(globalTime * 2.6 + l.phase) * 0.75
        );
        this._dummy.scale.setScalar(1);
        this._dummy.updateMatrix();
        this.leafMesh.setMatrixAt(i, this._dummy.matrix);
      }
      this.leafMesh.instanceMatrix.needsUpdate = true;
    }

    this.fireflyPoints.visible =
      sceneData.weather === 'fireflies' ||
      sceneData.weather === 'sparkles' ||
      sceneData.background === 'night_village' ||
      sceneData.timeOfDay === 'night' ||
      sceneData.timeOfDay === 'dusk' ||
      sceneData.mood === 'magical';
    if (this.fireflyPoints.visible) {
      this.fireflyPoints.position.y = Math.sin(globalTime * 1.4) * 0.26;
      (this.fireflyPoints.material as THREE.PointsMaterial).opacity =
        0.55 + Math.abs(Math.sin(globalTime * 2.4)) * 0.45;
    }

    this.rainLines.visible =
      sceneData.weather === 'rain' ||
      sceneData.weatherCondition === 'rainy' ||
      sceneData.weatherCondition === 'stormy';
    if (this.rainLines.visible) {
      this.rainLines.position.y = -((globalTime * 11) % 3.5);
    }

    if (isWalkHome && walk) {
      (window as unknown as Record<string, unknown>).__walkDbg = {
        cam: [this.camera.position.x, this.camera.position.y, this.camera.position.z],
        look: [lookX, lookY, lookZ],
        char: [charX, charZ],
        scale: charScale,
        fov: this.camera.fov,
        walk,
        arriveBlend: walkArriveBlend,
      };
    }

    this.renderer.render(this.scene, this.camera);
    return this.canvas;
  }

  public dispose() {
    this.character.dispose();
    this.heroStall?.dispose();
    this.buyers.forEach((b) => b.dispose());
    this.purchaseBag?.dispose();
    this.payCoin?.dispose();
    this.pmremGenerator.dispose();
    this.renderer.dispose();
  }
}
