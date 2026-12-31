import * as THREE from 'three';
import { CharacterExpression, CharacterStyle, StoryScene } from '../types/story';

/**
 * Fully 3D, rigged, lip-synced storybook character.
 *
 * Replaces the old flat 2D canvas cutout billboard with a real volumetric Three.js
 * character: sculpted head, hair, woven tunic, shorts, limbs with joints, expressive
 * eyes/brows/mouth, glasses, straw hat, and 3D props (shovel, basket, lantern, coin,
 * book, broom, bag). All animation is a pure function of time + inputs so preview and
 * frame-by-frame MP4 export are deterministic.
 */

export interface CharacterAnimState {
  basketFill: number;
  basketItemColor: string;
  lanternGlow: number;
  /** Staged as market vendor behind a counter: arms rest on counter + reach to trade. */
  vendorMode?: boolean;
  vendorReachRight?: number;
  vendorReachLeft?: number;
  /** Walk-home shot: planted-foot walk cycle carrying a lantern (left) and empty bayong (right). */
  walkHome?: boolean;
  /** Stride phase in radians (frozen while arriving at the door). */
  walkPhase?: number;
  /** 0 while walking, eases to 1 while stopping at the door. */
  walkArrive?: number;
  /** Face expression override (e.g. happy smile once he reaches home). */
  faceExpression?: CharacterExpression;
}

/** Walk-home ground speed (m/s) and stride cadence (Hz). */
export const WALK_SPEED = 1.3;
export const WALK_CYCLE_FREQ = 1.3;
export const WALK_HALF_STEP = 0.28;
const WALK_STANCE_FRAC = 0.56;
const WALK_FOOT_Y = 0.1;
const WALK_THIGH = 0.34;
const WALK_SHIN = 0.36;

export interface CharacterRig {
  group: THREE.Group;
  update(
    scene: StoryScene,
    style: CharacterStyle,
    time: number,
    audioLevel: number,
    animState: CharacterAnimState | undefined
  ): void;
  dispose(): void;
}

const HIP_Y = 0.95;
const HEAD_Y = 1.17;
const UPPER_LEN = 0.3;
const FORE_LEN = 0.31;
const SHOULDER_L = new THREE.Vector3(-0.375, 0.5, 0);
const SHOULDER_R = new THREE.Vector3(0.375, 0.5, 0);
const DOWN = new THREE.Vector3(0, -1, 0);
const UP_AXIS = new THREE.Vector3(0, 1, 0);
const RIGHT_AXIS = new THREE.Vector3(1, 0, 0);

/**
 * One full digging stroke (seconds): ready -> windup -> bite into soil ->
 * scoop -> lift -> dump/flick -> return. Joint targets are authored in rig
 * space (world-like character space) and interpolated with a cyclic cubic
 * Hermite spline so the loop is smooth and deterministic in time.
 */
const DIG_CYCLE = 1.7;

interface DigKeyFrame {
  u: number;
  /** T-grip centre in body-local space (in front of the chest). */
  topX: number;
  topY: number;
  topZ: number;
  /** Shaft tilt toward +Z in rig space (radians from vertical). */
  phi: number;
  /** Yaw around vertical (radians, + = toward screen right). */
  yaw: number;
  /** Roll around the shaft at the dump (radians, negative = tip soil to the right). */
  roll: number;
  /** Hip height above the ground (rig space). */
  bodyY: number;
  /** Forward torso lean (radians around X). */
  lean: number;
}

const DIG_KEYS: DigKeyFrame[] = [
  // ready: T-bar held in front of the chest, blade resting in the dig spot
  { u: 0.0, topX: 0.02, topY: 0.5, topZ: 0.45, phi: 0.4, yaw: 0.0, roll: 0.0, bodyY: 0.9, lean: 0.28 },
  // windup: rise slightly and lift the blade clear of the soil
  { u: 0.18, topX: 0.02, topY: 0.55, topZ: 0.43, phi: 0.38, yaw: 0.0, roll: 0.0, bodyY: 0.94, lean: 0.2 },
  // dig: crouch + push the blade down into the soil
  { u: 0.36, topX: 0.02, topY: 0.56, topZ: 0.45, phi: 0.39, yaw: 0.0, roll: 0.0, bodyY: 0.84, lean: 0.34 },
  // scoop: lean in, press deeper and start prying the loaded blade loose
  { u: 0.48, topX: 0.02, topY: 0.55, topZ: 0.46, phi: 0.42, yaw: 0.0, roll: -0.05, bodyY: 0.83, lean: 0.38 },
  // lift: straighten up and raise the loaded blade out of the hole
  { u: 0.65, topX: 0.02, topY: 0.53, topZ: 0.46, phi: 0.62, yaw: 0.0, roll: -0.25, bodyY: 0.9, lean: 0.3 },
  // dump: turn and roll the blade to the right so the soil slides off
  { u: 0.81, topX: 0.01, topY: 0.51, topZ: 0.47, phi: 0.6, yaw: 0.55, roll: -0.8, bodyY: 0.88, lean: 0.34 },
  // return toward the ready stance
  { u: 0.92, topX: 0.02, topY: 0.52, topZ: 0.45, phi: 0.46, yaw: 0.15, roll: -0.2, bodyY: 0.91, lean: 0.28 },
  // loop back to ready
  { u: 1.0, topX: 0.02, topY: 0.5, topZ: 0.45, phi: 0.4, yaw: 0.0, roll: 0.0, bodyY: 0.9, lean: 0.28 },
];

function hermiteKey(
  p0: number,
  p1: number,
  p2: number,
  p3: number,
  u0: number,
  u1: number,
  u2: number,
  u3: number,
  s: number
): number {
  const h = u2 - u1;
  const m1 = (p2 - p0) / (u2 - u0);
  const m2 = (p3 - p1) / (u3 - u1);
  const s2 = s * s;
  const s3 = s2 * s;
  return (
    (2 * s3 - 3 * s2 + 1) * p1 +
    (s3 - 2 * s2 + s) * h * m1 +
    (-2 * s3 + 3 * s2) * p2 +
    (s3 - s2) * h * m2
  );
}

const _digOut: DigKeyFrame = { ...DIG_KEYS[0] };

/** Samples the cyclic digging stroke at normalized phase u (any real number). */
function sampleDigPose(uRaw: number): DigKeyFrame {
  const unique = DIG_KEYS.length - 1; // last key duplicates the first
  const u = ((uRaw % 1) + 1) % 1;
  let i = unique - 1;
  for (let k = 0; k < unique - 1; k++) {
    if (u >= DIG_KEYS[k].u && u < DIG_KEYS[k + 1].u) {
      i = k;
      break;
    }
  }
  const k1 = DIG_KEYS[i];
  const k2 = DIG_KEYS[i + 1];
  const k0 = i > 0 ? DIG_KEYS[i - 1] : DIG_KEYS[unique - 1];
  const k3 = i + 2 <= unique ? DIG_KEYS[i + 2] : DIG_KEYS[1];
  const u0 = i > 0 ? k0.u : k0.u - 1;
  const u3 = i + 2 <= unique ? k3.u : k3.u + 1;
  const s = (u - k1.u) / (k2.u - k1.u);
  _digOut.u = u;
  _digOut.topX = hermiteKey(k0.topX, k1.topX, k2.topX, k3.topX, u0, k1.u, k2.u, u3, s);
  _digOut.topY = hermiteKey(k0.topY, k1.topY, k2.topY, k3.topY, u0, k1.u, k2.u, u3, s);
  _digOut.topZ = hermiteKey(k0.topZ, k1.topZ, k2.topZ, k3.topZ, u0, k1.u, k2.u, u3, s);
  _digOut.phi = hermiteKey(k0.phi, k1.phi, k2.phi, k3.phi, u0, k1.u, k2.u, u3, s);
  _digOut.yaw = hermiteKey(k0.yaw, k1.yaw, k2.yaw, k3.yaw, u0, k1.u, k2.u, u3, s);
  _digOut.roll = hermiteKey(k0.roll, k1.roll, k2.roll, k3.roll, u0, k1.u, k2.u, u3, s);
  _digOut.bodyY = hermiteKey(k0.bodyY, k1.bodyY, k2.bodyY, k3.bodyY, u0, k1.u, k2.u, u3, s);
  _digOut.lean = hermiteKey(k0.lean, k1.lean, k2.lean, k3.lean, u0, k1.u, k2.u, u3, s);
  return _digOut;
}

function smoothStep01(v: number): number {
  const c = Math.max(0, Math.min(1, v));
  return c * c * (3 - 2 * c);
}

function makeFabricTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 256, 256);
  // Fine warp/weft weave
  for (let i = 0; i < 256; i += 8) {
    ctx.fillStyle = 'rgba(0,0,0,0.055)';
    ctx.fillRect(0, i, 256, 2);
    ctx.fillStyle = 'rgba(0,0,0,0.045)';
    ctx.fillRect(i, 0, 2, 256);
  }
  // Woven plaid diagonal threads
  ctx.strokeStyle = 'rgba(38, 20, 6, 0.22)';
  ctx.lineWidth = 3;
  for (let i = -256; i < 512; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 256, 256);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(i + 256, 0);
    ctx.lineTo(i, 256);
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2.4, 2.4);
  t.anisotropy = 4;
  return t;
}

function makeStrawTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 256, 256);
  // Coiled straw rows
  for (let y = 0; y < 256; y += 7) {
    ctx.fillStyle = 'rgba(96, 62, 14, 0.2)';
    ctx.fillRect(0, y, 256, 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.fillRect(0, y + 3, 256, 1);
  }
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < 520; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const len = 6 + rand() * 16;
    ctx.strokeStyle = rand() > 0.5 ? 'rgba(112, 74, 22, 0.35)' : 'rgba(255, 240, 180, 0.35)';
    ctx.lineWidth = 1.2 + rand() * 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rand() - 0.5) * 5, y + len);
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(4, 2);
  t.anisotropy = 4;
  return t;
}

function makeGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255, 236, 170, 1)');
  g.addColorStop(0.35, 'rgba(255, 205, 100, 0.55)');
  g.addColorStop(1, 'rgba(255, 180, 60, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface ArmRefs {
  shoulder: THREE.Group;
  elbow: THREE.Group;
  hand: THREE.Group;
}

interface ArmSolution {
  upperDir: THREE.Vector3;
  foreDir: THREE.Vector3;
  handPos: THREE.Vector3;
}

/** Analytic 2-bone IK so poses are authored as intuitive hand targets in body space. */
function solveArm(
  shoulder: THREE.Vector3,
  target: THREE.Vector3,
  hint: THREE.Vector3,
  a = UPPER_LEN,
  b = FORE_LEN
): ArmSolution {
  const delta = target.clone().sub(shoulder);
  let d = delta.length();
  const maxReach = a + b - 0.006;
  if (d > maxReach) {
    delta.multiplyScalar(maxReach / d);
    d = maxReach;
  }
  if (d < 0.06) {
    delta.set(0, -0.06, 0);
    d = 0.06;
  }
  const dir = delta.clone().normalize();
  const along = (a * a - b * b + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, a * a - along * along));
  const perp = hint.clone().addScaledVector(dir, -hint.dot(dir));
  if (perp.lengthSq() < 1e-6) {
    perp.set(dir.y, -dir.x, 0.2).addScaledVector(dir, -hint.dot(dir));
  }
  perp.normalize();
  const elbow = shoulder.clone().addScaledVector(dir, along).addScaledVector(perp, h);
  const upperDir = elbow.clone().sub(shoulder).normalize();
  const foreDir = shoulder.clone().add(delta).sub(elbow).normalize();
  const handPos = shoulder
    .clone()
    .addScaledVector(upperDir, a)
    .addScaledVector(foreDir, b);
  return { upperDir, foreDir, handPos };
}

function applyArmIk(arm: ArmRefs, sol: ArmSolution) {
  const qS = new THREE.Quaternion().setFromUnitVectors(DOWN, sol.upperDir);
  const qF = new THREE.Quaternion().setFromUnitVectors(DOWN, sol.foreDir);
  arm.shoulder.quaternion.copy(qS);
  arm.elbow.quaternion.copy(qS.invert().multiply(qF));
}

export function createCharacterRig(): CharacterRig {
  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];
  const disposableTex: THREE.Texture[] = [];

  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    disposableGeos.push(g);
    return g;
  };
  const mat = <T extends THREE.Material>(m: T): T => {
    disposableMats.push(m);
    return m;
  };
  const add = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    material: THREE.Material,
    x = 0,
    y = 0,
    z = 0
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const fabricTex = makeFabricTexture();
  disposableTex.push(fabricTex);
  const strawTex = makeStrawTexture();
  disposableTex.push(strawTex);
  const glowTex = makeGlowTexture();
  disposableTex.push(glowTex);

  // ---------------------------------------------------------------- materials
  const skinMat = mat(
    new THREE.MeshStandardMaterial({ color: '#9e6844', roughness: 0.58, metalness: 0.0 })
  );
  const skinShadeMat = mat(
    new THREE.MeshStandardMaterial({ color: '#7c5235', roughness: 0.62, metalness: 0.0 })
  );
  const shirtMat = mat(
    new THREE.MeshStandardMaterial({ color: '#ae7f54', roughness: 0.86, map: fabricTex })
  );
  const collarMat = mat(
    new THREE.MeshStandardMaterial({ color: '#8e6743', roughness: 0.86, map: fabricTex })
  );
  const shortsMat = mat(
    new THREE.MeshStandardMaterial({ color: '#756657', roughness: 0.88, map: fabricTex })
  );
  const beltMat = mat(new THREE.MeshStandardMaterial({ color: '#4c3b2a', roughness: 0.8 }));
  const buttonMat = mat(
    new THREE.MeshStandardMaterial({ color: '#5b3a20', roughness: 0.6, metalness: 0.1 })
  );
  const hairMat = mat(new THREE.MeshStandardMaterial({ color: '#2a1c15', roughness: 0.72 }));
  const strawMat = mat(
    new THREE.MeshStandardMaterial({ color: '#e6bf63', roughness: 0.92, map: strawTex })
  );
  const strawDarkMat = mat(
    new THREE.MeshStandardMaterial({ color: '#c9983f', roughness: 0.92, map: strawTex })
  );
  const bandMat = mat(new THREE.MeshStandardMaterial({ color: '#c83430', roughness: 0.72 }));
  const sandalMat = mat(new THREE.MeshStandardMaterial({ color: '#8a5630', roughness: 0.78 }));
  const eyeWhiteMat = mat(
    new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.28,
      emissive: '#3a3a3a',
      emissiveIntensity: 0.35,
    })
  );
  const irisMat = mat(new THREE.MeshStandardMaterial({ color: '#3a2416', roughness: 0.3 }));
  const pupilMat = mat(new THREE.MeshStandardMaterial({ color: '#120c09', roughness: 0.25 }));
  const highlightMat = mat(
    new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false })
  );
  const browMat = mat(new THREE.MeshStandardMaterial({ color: '#2a1c15', roughness: 0.7 }));
  const mouthMat = mat(new THREE.MeshStandardMaterial({ color: '#420f15', roughness: 0.65 }));
  const tongueMat = mat(new THREE.MeshStandardMaterial({ color: '#ea6a77', roughness: 0.55 }));
  const cheekMat = mat(
    new THREE.MeshStandardMaterial({
      color: '#ea7a72',
      roughness: 0.9,
      transparent: true,
      opacity: 0.55,
      emissive: '#5a2420',
      emissiveIntensity: 0.3,
      depthWrite: false,
    })
  );
  const freckleMat = mat(new THREE.MeshStandardMaterial({ color: '#4d2a18', roughness: 0.8 }));
  const glassFrameMat = mat(
    new THREE.MeshStandardMaterial({ color: '#2f2a26', roughness: 0.42, metalness: 0.35 })
  );
  const lensMat = mat(
    new THREE.MeshStandardMaterial({
      color: '#cdeeff',
      roughness: 0.08,
      metalness: 0.1,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    })
  );
  const capMat = mat(new THREE.MeshStandardMaterial({ color: '#2d68b8', roughness: 0.78 }));

  // prop materials
  const woodMat = mat(new THREE.MeshStandardMaterial({ color: '#9c6334', roughness: 0.78 }));
  const metalMat = mat(
    new THREE.MeshStandardMaterial({
      color: '#cfd8e0',
      roughness: 0.3,
      metalness: 0.65,
      emissive: '#2b333a',
      emissiveIntensity: 0.35,
    })
  );
  const basketMat = mat(
    new THREE.MeshStandardMaterial({ color: '#c88d4b', roughness: 0.84, map: fabricTex })
  );
  const basketRimMat = mat(new THREE.MeshStandardMaterial({ color: '#96602f', roughness: 0.8 }));
  const basketInsideMat = mat(
    new THREE.MeshStandardMaterial({ color: '#4a2d14', roughness: 0.96 })
  );
  const basketItemMat = mat(
    new THREE.MeshStandardMaterial({
      color: '#ffa826',
      roughness: 0.42,
      emissive: '#5a3306',
      emissiveIntensity: 0.22,
    })
  );
  const goldMat = mat(
    new THREE.MeshStandardMaterial({
      color: '#ffd447',
      roughness: 0.24,
      metalness: 0.75,
      emissive: '#8a6408',
      emissiveIntensity: 0.45,
    })
  );
  const lanternFrameMat = mat(
    new THREE.MeshStandardMaterial({ color: '#3b2b1d', roughness: 0.65, metalness: 0.25 })
  );
  const lanternGlassMat = mat(
    new THREE.MeshStandardMaterial({
      color: '#ffe17d',
      emissive: '#ffc94e',
      emissiveIntensity: 1.8,
      roughness: 0.32,
    })
  );
  const bagMat = mat(new THREE.MeshStandardMaterial({ color: '#b98b5b', roughness: 0.88 }));
  const bookCoverMat = mat(new THREE.MeshStandardMaterial({ color: '#8c3b2c', roughness: 0.78 }));
  const bookPageMat = mat(new THREE.MeshStandardMaterial({ color: '#f1e7d0', roughness: 0.9 }));
  const sweatMat = mat(
    new THREE.MeshStandardMaterial({
      color: '#7fd9ff',
      roughness: 0.18,
      emissive: '#2c6f96',
      emissiveIntensity: 0.5,
      transparent: true,
      opacity: 0.92,
    })
  );
  const bubbleMat = mat(
    new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.6,
      emissive: '#8a8a8a',
      emissiveIntensity: 0.3,
    })
  );
  const dirtMat = mat(new THREE.MeshStandardMaterial({ color: '#7a5333', roughness: 0.95 }));

  // ---------------------------------------------------------------- hierarchy
  const group = new THREE.Group();
  const rig = new THREE.Group();
  group.add(rig);

  const bodyRoot = new THREE.Group();
  bodyRoot.position.y = HIP_Y;
  rig.add(bodyRoot);

  // ---- Shorts hip block + waistband
  const hipBlock = add(
    bodyRoot,
    track(new THREE.SphereGeometry(0.39, 24, 16)),
    shortsMat,
    0,
    -0.02,
    0
  );
  hipBlock.scale.set(1.0, 0.56, 0.84);

  const waistband = add(
    bodyRoot,
    track(new THREE.TorusGeometry(0.362, 0.036, 8, 30)),
    beltMat,
    0,
    0.135,
    0
  );
  waistband.rotation.x = Math.PI / 2;

  // Female skirt/dress overlay (toggled by style.gender)
  const skirtMat = mat(new THREE.MeshStandardMaterial({ color: '#7a4a6a', roughness: 0.9, map: fabricTex }));
  const skirt = add(
    bodyRoot,
    track(new THREE.CylinderGeometry(0.42, 0.62, 0.62, 28, 1, true)),
    skirtMat,
    0,
    -0.18,
    0
  );
  skirt.castShadow = true;
  skirt.receiveShadow = true;
  skirt.visible = false;
  const skirtHem = add(bodyRoot, track(new THREE.TorusGeometry(0.62, 0.03, 8, 32)), skirtMat, 0, -0.49, 0);
  skirtHem.rotation.x = Math.PI / 2;
  skirtHem.visible = false;

  // ---- Woven tunic torso (sculpted lathe with belly, chest, shoulders)
  const torsoProfile = [
    new THREE.Vector2(0.325, 0.02),
    new THREE.Vector2(0.378, 0.085),
    new THREE.Vector2(0.402, 0.2),
    new THREE.Vector2(0.392, 0.33),
    new THREE.Vector2(0.357, 0.445),
    new THREE.Vector2(0.312, 0.53),
    new THREE.Vector2(0.232, 0.588),
    new THREE.Vector2(0.15, 0.616),
  ];
  add(bodyRoot, track(new THREE.LatheGeometry(torsoProfile, 30)), shirtMat, 0, 0, 0);

  // Open collar: skin V patch + rolled collar ring
  const neckPatch = add(
    bodyRoot,
    track(new THREE.SphereGeometry(0.12, 16, 12)),
    skinMat,
    0,
    0.565,
    0.272
  );
  neckPatch.scale.set(0.86, 0.64, 0.32);
  neckPatch.rotation.x = -0.28;

  const collar = add(
    bodyRoot,
    track(new THREE.TorusGeometry(0.162, 0.033, 8, 26)),
    collarMat,
    0,
    0.6,
    0.015
  );
  collar.rotation.x = Math.PI / 2 - 0.12;

  // Wooden buttons
  for (const [by, bz, r] of [
    [0.42, 0.373, 0.03],
    [0.28, 0.399, 0.032],
    [0.14, 0.402, 0.03],
  ] as Array<[number, number, number]>) {
    const btn = add(bodyRoot, track(new THREE.SphereGeometry(r, 10, 8)), buttonMat, 0, by, bz);
    btn.scale.set(1, 1, 0.45);
    btn.castShadow = false;
  }

  // Woven tunic hem trim hugging the lathe base
  const tunicHem = add(
    bodyRoot,
    track(new THREE.TorusGeometry(0.342, 0.024, 8, 30)),
    collarMat,
    0,
    0.05,
    0
  );
  tunicHem.rotation.x = Math.PI / 2;
  tunicHem.castShadow = false;

  // Patch pocket on the chest with a little wooden button
  const pocket = add(
    bodyRoot,
    track(new THREE.BoxGeometry(0.125, 0.115, 0.03)),
    collarMat,
    0.15,
    0.325,
    0.352
  );
  pocket.rotation.y = 0.39;
  pocket.rotation.x = -0.06;
  pocket.castShadow = false;
  const pocketBtn = add(
    bodyRoot,
    track(new THREE.SphereGeometry(0.019, 8, 6)),
    buttonMat,
    0.16,
    0.306,
    0.37
  );
  pocketBtn.scale.set(1, 1, 0.45);
  pocketBtn.castShadow = false;

  // ---- Neck
  add(
    bodyRoot,
    track(new THREE.CylinderGeometry(0.112, 0.125, 0.18, 16)),
    skinMat,
    0,
    0.665,
    0
  );

  // ---- Legs
  interface LegRefs {
    leg: THREE.Group;
    knee: THREE.Group;
    foot: THREE.Group;
  }
  const buildLeg = (side: -1 | 1): LegRefs => {
    const leg = new THREE.Group();
    leg.position.set(side * 0.185, 0.8, 0);
    rig.add(leg);

    const cuff = add(
      leg,
      track(new THREE.CapsuleGeometry(0.162, 0.13, 6, 16)),
      shortsMat,
      0,
      -0.095,
      0
    );
    cuff.scale.set(1.02, 1.0, 1.0);

    // Rolled hem hugging the bottom of the shorts cuff
    const hem = add(
      leg,
      track(new THREE.TorusGeometry(0.146, 0.024, 8, 20)),
      collarMat,
      0,
      -0.168,
      0
    );
    hem.rotation.x = Math.PI / 2;
    hem.castShadow = false;

    add(leg, track(new THREE.CapsuleGeometry(0.092, 0.16, 6, 14)), skinMat, 0, -0.2, 0);

    const knee = new THREE.Group();
    knee.position.y = -0.34;
    leg.add(knee);

    // Rounded knee cap hides the seam between thigh and shin
    const kneeCap = add(knee, track(new THREE.SphereGeometry(0.089, 14, 12)), skinMat, 0, 0, 0);
    kneeCap.scale.set(0.98, 0.96, 1.02);

    add(knee, track(new THREE.CapsuleGeometry(0.086, 0.165, 6, 14)), skinMat, 0, -0.15, 0);

    // Foot group: bare foot resting on a woven sandal sole with a toe strap
    const foot = new THREE.Group();
    foot.position.set(0, -0.36, 0.02);
    knee.add(foot);

    const footMesh = add(
      foot,
      track(new THREE.CapsuleGeometry(0.098, 0.17, 6, 14)),
      skinMat,
      0,
      0.0,
      0.06
    );
    footMesh.rotation.x = Math.PI / 2;
    footMesh.scale.set(1.12, 1.0, 0.6);

    const sole = add(
      foot,
      track(new THREE.BoxGeometry(0.24, 0.042, 0.37)),
      sandalMat,
      0,
      -0.078,
      0.065
    );
    sole.castShadow = false;

    const strap = add(
      foot,
      track(new THREE.TorusGeometry(0.094, 0.024, 6, 16, Math.PI)),
      sandalMat,
      0,
      0.005,
      0.11
    );
    strap.rotation.x = 0.16;
    strap.castShadow = false;

    return { leg, knee, foot };
  };
  const legL = buildLeg(-1);
  const legR = buildLeg(1);

  // ---- Arms
  const buildArm = (side: -1 | 1): ArmRefs => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.375, 0.5, 0);
    bodyRoot.add(shoulder);

    const sleeve = add(
      shoulder,
      track(new THREE.CapsuleGeometry(0.126, 0.09, 6, 16)),
      shirtMat,
      0,
      -0.1,
      0
    );
    sleeve.scale.set(1.0, 1.0, 0.96);

    // Rolled sleeve cuff hugging the hem of the short sleeve
    const cuffTrim = add(
      shoulder,
      track(new THREE.TorusGeometry(0.101, 0.026, 8, 20)),
      collarMat,
      0,
      -0.222,
      0
    );
    cuffTrim.rotation.x = Math.PI / 2;
    cuffTrim.castShadow = false;

    add(shoulder, track(new THREE.CapsuleGeometry(0.083, 0.16, 6, 14)), skinMat, 0, -0.165, 0);

    const elbow = new THREE.Group();
    elbow.position.y = -0.3;
    shoulder.add(elbow);

    // Rounded elbow cap closes the joint seam when the arm bends
    const elbowCap = add(elbow, track(new THREE.SphereGeometry(0.082, 12, 10)), skinMat, 0, 0, 0);
    elbowCap.castShadow = false;

    add(elbow, track(new THREE.CapsuleGeometry(0.08, 0.16, 6, 14)), skinMat, 0, -0.145, 0);

    const hand = new THREE.Group();
    hand.position.y = -0.305;
    elbow.add(hand);

    const palm = add(hand, track(new THREE.SphereGeometry(0.105, 16, 12)), skinMat, 0, -0.02, 0);
    palm.scale.set(1.0, 1.05, 0.86);

    const thumb = add(
      hand,
      track(new THREE.SphereGeometry(0.05, 10, 8)),
      skinMat,
      -side * 0.086,
      -0.01,
      0.06
    );
    thumb.scale.set(0.74, 1.15, 0.84);
    thumb.castShadow = false;

    // Four soft curled fingers give the hand a readable cartoon fist
    const fingerGeo = track(new THREE.CapsuleGeometry(0.027, 0.05, 4, 8));
    for (let f = 0; f < 4; f++) {
      const fx = -0.06 + f * 0.04;
      const finger = add(hand, fingerGeo, skinMat, fx, -0.108, 0.03);
      finger.rotation.x = 0.55;
      finger.rotation.z = (f - 1.5) * -0.09;
      finger.scale.set(1, 0.95, 1);
      finger.castShadow = false;
    }

    return { shoulder, elbow, hand };
  };
  const armL = buildArm(-1);
  const armR = buildArm(1);

  // ---- Head
  const headPivot = new THREE.Group();
  headPivot.position.set(0, HEAD_Y, 0);
  bodyRoot.add(headPivot);
  const head = new THREE.Group();
  headPivot.add(head);

  const skull = add(head, track(new THREE.SphereGeometry(0.46, 40, 30)), skinMat, 0, 0, 0);
  skull.scale.set(1.0, 1.03, 0.94);

  // Hair cap + sculpted fringe locks + sideburn tufts
  // (kept slightly outside the skull surface and ending at the upper forehead so
  //  the hairline reads as a clean, styled edge instead of a cap/skull intersection)
  const hairCap = add(
    head,
    track(new THREE.SphereGeometry(0.476, 34, 24, 0, Math.PI * 2, 0, Math.PI * 0.43)),
    hairMat,
    0,
    0.03,
    -0.012
  );
  hairCap.rotation.x = -0.34;
  hairCap.scale.set(1.006, 1.04, 0.97);

  // Longer hair for female / long-hair styles (toggled by style.gender)
  const longHairBack = add(
    head,
    track(new THREE.SphereGeometry(0.44, 28, 22)),
    hairMat,
    0,
    -0.22,
    -0.12
  );
  longHairBack.scale.set(0.92, 1.25, 0.78);
  longHairBack.visible = false;
  const ponytail = add(head, track(new THREE.SphereGeometry(0.16, 16, 14)), hairMat, 0, -0.62, -0.34);
  ponytail.scale.set(0.72, 1.35, 0.72);
  ponytail.visible = false;
  const hairBow = add(head, track(new THREE.SphereGeometry(0.11, 12, 10)), bandMat, 0, -0.05, -0.48);
  hairBow.scale.set(1.6, 0.7, 0.6);
  hairBow.visible = false;

  // Swept fringe locks peeking from under the hairline for a soft storybook silhouette
  const fringeSpecs: Array<[number, number, number, number, number]> = [
    // x, y, width, sweep, length
    [-0.305, 0.262, 0.07, 0.55, 0.072],
    [-0.245, 0.284, 0.072, 0.45, 0.082],
    [-0.185, 0.298, 0.082, 0.34, 0.09],
    [-0.115, 0.306, 0.07, 0.24, 0.078],
    [-0.04, 0.312, 0.092, 0.12, 0.102],
    [0.045, 0.31, 0.072, -0.06, 0.082],
    [0.11, 0.302, 0.084, -0.24, 0.092],
    [0.18, 0.294, 0.07, -0.36, 0.078],
    [0.245, 0.272, 0.074, -0.5, 0.078],
  ];
  for (const [lx, ly, lw, sweep, llen] of fringeSpecs) {
    const sy = ly / 1.03;
    const surfZ = Math.sqrt(Math.max(0.01, 0.46 * 0.46 - sy * sy - lx * lx)) * 0.94;
    const lock = add(
      head,
      track(new THREE.SphereGeometry(1, 14, 10)),
      hairMat,
      lx,
      ly - llen * 0.5,
      surfZ + 0.022
    );
    lock.scale.set(lw, llen, 0.045);
    lock.rotation.x = -0.48;
    lock.rotation.z = sweep;
    lock.castShadow = false;
  }
  for (const side of [-1, 1] as const) {
    const tuft = add(
      head,
      track(new THREE.SphereGeometry(0.09, 12, 10)),
      hairMat,
      side * 0.408,
      0.085,
      0.118
    );
    tuft.scale.set(0.55, 0.95, 0.62);
  }

  // Ears
  for (const side of [-1, 1] as const) {
    const ear = add(
      head,
      track(new THREE.SphereGeometry(0.105, 14, 12)),
      skinMat,
      side * 0.452,
      -0.02,
      0.01
    );
    ear.scale.set(0.42, 0.86, 0.74);
    const inner = add(
      head,
      track(new THREE.SphereGeometry(0.06, 10, 8)),
      skinShadeMat,
      side * 0.474,
      -0.02,
      0.03
    );
    inner.scale.set(0.3, 0.7, 0.55);
    inner.castShadow = false;
  }

  // ---- Eyes
  interface EyeRefs {
    root: THREE.Group;
    open: THREE.Group;
    gaze: THREE.Group;
    lid: THREE.Mesh;
    arc: THREE.Mesh;
  }
  const buildEye = (side: -1 | 1): EyeRefs => {
    const root = new THREE.Group();
    root.position.set(side * 0.165, 0.035, 0.398);
    head.add(root);

    const open = new THREE.Group();
    root.add(open);

    const white = add(open, track(new THREE.SphereGeometry(0.1, 20, 16)), eyeWhiteMat, 0, 0, 0);
    white.scale.set(0.95, 1.18, 0.42);
    white.castShadow = false;

    const gaze = new THREE.Group();
    gaze.position.z = 0.03;
    open.add(gaze);

    const iris = add(gaze, track(new THREE.SphereGeometry(0.058, 16, 12)), irisMat, 0, 0, 0);
    iris.scale.set(1, 1.18, 0.42);
    iris.castShadow = false;

    const pupil = add(
      gaze,
      track(new THREE.SphereGeometry(0.036, 12, 10)),
      pupilMat,
      0,
      0,
      0.018
    );
    pupil.scale.set(1, 1.18, 0.45);
    pupil.castShadow = false;

    const hl = add(gaze, track(new THREE.SphereGeometry(0.016, 8, 8)), highlightMat, -0.022, 0.032, 0.036);
    hl.castShadow = false;
    const hl2 = add(gaze, track(new THREE.SphereGeometry(0.008, 8, 8)), highlightMat, 0.02, -0.026, 0.038);
    hl2.castShadow = false;

    const lid = add(root, track(new THREE.SphereGeometry(0.106, 16, 12)), skinMat, 0, 0.085, 0.012);
    lid.scale.set(1.02, 0.62, 0.5);
    lid.visible = false;
    lid.castShadow = false;

    const arc = add(
      root,
      track(new THREE.TorusGeometry(0.07, 0.017, 6, 16, Math.PI)),
      browMat,
      0,
      -0.035,
      0.03
    );
    arc.visible = false;
    arc.castShadow = false;

    return { root, open, gaze, lid, arc };
  };
  const eyeL = buildEye(-1);
  const eyeR = buildEye(1);

  // ---- Eyebrows
  const buildBrow = (side: -1 | 1): THREE.Group => {
    const g = new THREE.Group();
    g.position.set(side * 0.165, 0.192, 0.436);
    head.add(g);
    const bar = add(g, track(new THREE.CapsuleGeometry(0.028, 0.105, 4, 8)), browMat, 0, 0, 0);
    bar.rotation.z = Math.PI / 2;
    bar.castShadow = false;
    return g;
  };
  const browL = buildBrow(-1);
  const browR = buildBrow(1);

  // ---- Cheeks, freckles, nose
  for (const side of [-1, 1] as const) {
    const cheek = add(
      head,
      track(new THREE.SphereGeometry(0.075, 14, 10)),
      cheekMat,
      side * 0.262,
      -0.09,
      0.342
    );
    cheek.scale.set(1.05, 0.62, 0.22);
    cheek.rotation.y = side * 0.52;
    cheek.castShadow = false;
  }

  const freckles: THREE.Mesh[] = [];
  const freckleSpots: Array<[number, number]> = [
    [-0.305, -0.055],
    [-0.255, -0.045],
    [-0.28, -0.105],
    [0.305, -0.055],
    [0.255, -0.045],
    [0.28, -0.105],
  ];
  for (const [fx, fy] of freckleSpots) {
    const fz = Math.sqrt(Math.max(0.01, 0.46 * 0.46 - fx * fx - fy * fy)) * 0.94;
    const f = add(
      head,
      track(new THREE.SphereGeometry(0.013, 8, 6)),
      freckleMat,
      fx,
      fy,
      fz + 0.004
    );
    f.scale.set(1, 1, 0.45);
    f.castShadow = false;
    freckles.push(f);
  }

  const nose = add(head, track(new THREE.SphereGeometry(0.058, 14, 12)), skinShadeMat, 0, -0.032, 0.455);
  nose.scale.set(1.0, 0.84, 0.9);

  // ---- Mouth
  const mouthRoot = new THREE.Group();
  mouthRoot.position.set(0, -0.172, 0.416);
  head.add(mouthRoot);

  const mouthCavity = add(
    mouthRoot,
    track(new THREE.SphereGeometry(0.1, 18, 14)),
    mouthMat,
    0,
    0,
    0
  );
  mouthCavity.scale.set(0.9, 0.25, 0.36);
  mouthCavity.castShadow = false;

  const mouthTongue = add(
    mouthRoot,
    track(new THREE.SphereGeometry(0.058, 12, 10)),
    tongueMat,
    0,
    -0.045,
    0.028
  );
  mouthTongue.scale.set(1.0, 0.5, 0.5);
  mouthTongue.visible = false;
  mouthTongue.castShadow = false;

  const mouthArc = add(
    mouthRoot,
    track(new THREE.TorusGeometry(0.082, 0.017, 6, 18, Math.PI)),
    browMat,
    0,
    0.05,
    0.03
  );
  mouthArc.castShadow = false;

  // ---- Glasses
  const glasses = new THREE.Group();
  head.add(glasses);
  for (const side of [-1, 1] as const) {
    add(
      glasses,
      track(new THREE.TorusGeometry(0.135, 0.017, 8, 30)),
      glassFrameMat,
      side * 0.165,
      0.035,
      0.462
    );
    const lens = add(
      glasses,
      track(new THREE.CircleGeometry(0.122, 26)),
      lensMat,
      side * 0.165,
      0.035,
      0.458
    );
    lens.castShadow = false;
    lens.receiveShadow = false;
    const temple = add(
      glasses,
      track(new THREE.CylinderGeometry(0.012, 0.012, 0.34, 6)),
      glassFrameMat,
      side * 0.385,
      0.062,
      0.3
    );
    temple.rotation.x = Math.PI / 2;
    temple.rotation.y = -side * 0.4;
    temple.castShadow = false;
  }
  const bridge = add(
    glasses,
    track(new THREE.CylinderGeometry(0.013, 0.013, 0.078, 8)),
    glassFrameMat,
    0,
    0.05,
    0.466
  );
  bridge.rotation.z = Math.PI / 2;
  bridge.castShadow = false;

  // ---- Straw hat
  const strawHat = new THREE.Group();
  // Sits slightly higher and tipped back so expressive eyebrows stay readable on camera
  strawHat.position.set(0, 0.335, 0.005);
  strawHat.rotation.x = -0.19;
  head.add(strawHat);

  const brim = add(
    strawHat,
    track(new THREE.CylinderGeometry(0.64, 0.685, 0.045, 48, 1)),
    strawMat,
    0,
    0,
    0
  );
  brim.scale.set(1, 1, 0.96);
  const brimRim = add(
    strawHat,
    track(new THREE.TorusGeometry(0.66, 0.028, 8, 48)),
    strawDarkMat,
    0,
    -0.006,
    0
  );
  brimRim.rotation.x = Math.PI / 2;
  brimRim.scale.set(1, 0.96, 1);

  const crownProfile = [
    new THREE.Vector2(0.0, 0.315),
    new THREE.Vector2(0.2, 0.305),
    new THREE.Vector2(0.3, 0.268),
    new THREE.Vector2(0.355, 0.188),
    new THREE.Vector2(0.385, 0.098),
    new THREE.Vector2(0.392, 0.02),
  ];
  add(strawHat, track(new THREE.LatheGeometry(crownProfile, 36)), strawMat, 0, 0.015, 0);

  const hatBand = add(
    strawHat,
    track(new THREE.CylinderGeometry(0.4, 0.404, 0.082, 36, 1, true)),
    bandMat,
    0,
    0.1,
    0
  );
  hatBand.castShadow = false;
  // Braided straw cords wrapped around the crown above the ribbon band
  const hatBraid = add(
    strawHat,
    track(new THREE.TorusGeometry(0.372, 0.02, 8, 40)),
    strawDarkMat,
    0,
    0.172,
    0
  );
  hatBraid.rotation.x = Math.PI / 2;
  hatBraid.castShadow = false;
  const hatBraid2 = add(
    strawHat,
    track(new THREE.TorusGeometry(0.342, 0.016, 8, 36)),
    strawDarkMat,
    0,
    0.215,
    0
  );
  hatBraid2.rotation.x = Math.PI / 2;
  hatBraid2.castShadow = false;
  const bandKnot = add(
    strawHat,
    track(new THREE.SphereGeometry(0.05, 10, 8)),
    bandMat,
    0.398,
    0.085,
    0.06
  );
  bandKnot.scale.set(0.7, 1.0, 0.9);
  bandKnot.castShadow = false;
  // Two little ribbon tails from the band
  const tailA = add(strawHat, track(new THREE.BoxGeometry(0.05, 0.17, 0.018)), bandMat, 0.425, -0.01, 0.075);
  tailA.rotation.z = 0.22;
  tailA.castShadow = false;
  const tailB = add(strawHat, track(new THREE.BoxGeometry(0.045, 0.14, 0.018)), bandMat, 0.39, 0.0, 0.11);
  tailB.rotation.z = -0.15;
  tailB.castShadow = false;

  // ---- Cap (alternate hat style)
  const cap = new THREE.Group();
  cap.position.set(0, 0.305, 0);
  cap.rotation.x = -0.1;
  head.add(cap);
  const capCrown = add(
    cap,
    track(new THREE.SphereGeometry(0.472, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.5)),
    capMat,
    0,
    0,
    0
  );
  capCrown.scale.set(1.0, 0.78, 1.0);
  const capVisor = add(
    cap,
    track(new THREE.SphereGeometry(0.42, 24, 10)),
    capMat,
    0,
    0.03,
    0.36
  );
  capVisor.scale.set(1.05, 0.11, 0.66);
  const capButton = add(cap, track(new THREE.SphereGeometry(0.045, 10, 8)), bandMat, 0, 0.37, 0);
  capButton.castShadow = false;

  // ---- Sweat drops
  const sweatDrops: THREE.Mesh[] = [];
  for (const [sx, sy, sz, sc] of [
    [-0.43, 0.14, 0.24, 1.0],
    [0.4, 0.06, 0.27, 0.78],
  ] as Array<[number, number, number, number]>) {
    const d = add(head, track(new THREE.SphereGeometry(0.05 * sc, 10, 8)), sweatMat, sx, sy, sz);
    d.scale.set(0.66, 1.2, 0.66);
    d.castShadow = false;
    sweatDrops.push(d);
  }

  // ---- Thought bubbles
  const thoughts = new THREE.Group();
  bodyRoot.add(thoughts);
  for (const [tx, ty, tr] of [
    [0.5, 1.44, 0.055],
    [0.61, 1.58, 0.085],
    [0.76, 1.78, 0.125],
  ] as Array<[number, number, number]>) {
    const b = add(thoughts, track(new THREE.SphereGeometry(tr, 14, 12)), bubbleMat, tx, ty, 0.12);
    b.castShadow = false;
  }
  thoughts.visible = false;

  // ---------------------------------------------------------------- props
  // Shovel (origin AT the T-grip handle so the hand grips the handle, blade toward -Y)
  const shovel = new THREE.Group();
  bodyRoot.add(shovel);
  add(shovel, track(new THREE.CylinderGeometry(0.032, 0.036, 0.98, 12)), woodMat, 0, -0.502, 0);
  // Rounded T-grip across the top of the shaft (centred on the group origin)
  const tGrip = add(shovel, track(new THREE.CapsuleGeometry(0.034, 0.2, 5, 12)), woodMat, 0, 0, 0);
  tGrip.rotation.z = Math.PI / 2;
  // Small grip collars where the T-bar meets the shaft
  for (const gx of [-0.07, 0.07]) {
    const collarGrip = add(
      shovel,
      track(new THREE.CylinderGeometry(0.038, 0.038, 0.035, 10)),
      metalMat,
      gx,
      0,
      0.012
    );
    collarGrip.rotation.z = Math.PI / 2;
    collarGrip.castShadow = false;
  }
  // Metal collar & socket ring where the shaft meets the blade
  add(shovel, track(new THREE.CylinderGeometry(0.064, 0.048, 0.15, 12)), metalMat, 0, -1.017, 0);
  const socketRing = add(shovel, track(new THREE.TorusGeometry(0.063, 0.014, 6, 16)), metalMat, 0, -0.946, 0);
  socketRing.rotation.x = Math.PI / 2;
  socketRing.castShadow = false;
  // Forged spade blade: curved shoulders tapering to a rounded point
  const spadeShape = new THREE.Shape();
  spadeShape.moveTo(0, 0.2);
  spadeShape.bezierCurveTo(0.075, 0.195, 0.15, 0.13, 0.172, 0.02);
  spadeShape.bezierCurveTo(0.19, -0.09, 0.115, -0.2, 0, -0.265);
  spadeShape.bezierCurveTo(-0.115, -0.2, -0.19, -0.09, -0.172, 0.02);
  spadeShape.bezierCurveTo(-0.15, 0.13, -0.075, 0.195, 0, 0.2);
  const spadeGeo = track(
    new THREE.ExtrudeGeometry(spadeShape, {
      depth: 0.022,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.014,
      bevelSegments: 2,
      curveSegments: 12,
    })
  );
  spadeGeo.translate(0, 0, -0.011);
  add(shovel, spadeGeo, metalMat, 0, -1.107, 0);
  // Raised center rib + shoulder step for a readable forged spade
  const bladeRib = add(
    shovel,
    track(new THREE.CapsuleGeometry(0.021, 0.2, 5, 10)),
    metalMat,
    0,
    -1.094,
    0.026
  );
  bladeRib.castShadow = false;
  const bladeStep = add(
    shovel,
    track(new THREE.BoxGeometry(0.2, 0.038, 0.048)),
    metalMat,
    0,
    -0.966,
    0
  );
  bladeStep.castShadow = false;

  // Loaded soil clump carried on the blade while digging (shown/hidden per dig phase)
  const bladeSoil = new THREE.Group();
  bladeSoil.position.set(0, -1.16, 0.075);
  bladeSoil.visible = false;
  shovel.add(bladeSoil);
  const bladeSoilMat = mat(new THREE.MeshStandardMaterial({ color: '#5b3b23', roughness: 0.98 }));
  const bladeSoilDark = mat(new THREE.MeshStandardMaterial({ color: '#3e2716', roughness: 0.98 }));
  const soilLumpA = add(
    bladeSoil,
    track(new THREE.IcosahedronGeometry(0.125, 1)),
    bladeSoilMat,
    0,
    0,
    0.02
  );
  soilLumpA.scale.set(1.0, 0.78, 0.55);
  soilLumpA.castShadow = false;
  const soilLumpB = add(
    bladeSoil,
    track(new THREE.IcosahedronGeometry(0.085, 1)),
    bladeSoilDark,
    0.06,
    0.072,
    0.028
  );
  soilLumpB.scale.set(0.95, 0.8, 0.55);
  soilLumpB.castShadow = false;
  const soilLumpC = add(
    bladeSoil,
    track(new THREE.IcosahedronGeometry(0.07, 1)),
    bladeSoilMat,
    -0.068,
    0.058,
    0.022
  );
  soilLumpC.scale.set(1.0, 0.76, 0.52);
  soilLumpC.castShadow = false;

  // Basket (origin at basket center)
  const basket = new THREE.Group();
  bodyRoot.add(basket);
  add(basket, track(new THREE.CylinderGeometry(0.245, 0.172, 0.25, 22)), basketMat, 0, 0, 0);
  const basketRim = add(basket, track(new THREE.TorusGeometry(0.245, 0.032, 8, 26)), basketRimMat, 0, 0.125, 0);
  basketRim.rotation.x = Math.PI / 2;
  // Little arched side handles tucked against the rim
  for (const side of [-1, 1] as const) {
    const handle = add(
      basket,
      track(new THREE.TorusGeometry(0.082, 0.019, 6, 16, Math.PI)),
      basketRimMat,
      side * 0.24,
      0.125,
      0
    );
    handle.rotation.y = Math.PI / 2;
    handle.castShadow = false;
  }
  const basketBottom = add(basket, track(new THREE.TorusGeometry(0.175, 0.022, 6, 22)), basketRimMat, 0, -0.12, 0);
  basketBottom.rotation.x = Math.PI / 2;
  for (const [wy, wr] of [
    [0.05, 0.232],
    [-0.04, 0.208],
  ] as Array<[number, number]>) {
    const ring = add(basket, track(new THREE.TorusGeometry(wr, 0.011, 6, 24)), basketRimMat, 0, wy, 0);
    ring.rotation.x = Math.PI / 2;
    ring.castShadow = false;
  }
  const basketInner = add(basket, track(new THREE.CircleGeometry(0.222, 22)), basketInsideMat, 0, 0.119, 0);
  basketInner.rotation.x = -Math.PI / 2;
  basketInner.castShadow = false;

  const basketFruitGeo = track(new THREE.SphereGeometry(0.088, 12, 10));
  const basketFruits: THREE.Mesh[] = [];
  const fruitSpots: Array<[number, number, number]> = [
    [-0.115, 0.158, 0.035],
    [0.065, 0.165, -0.02],
    [0.005, 0.16, 0.1],
    [-0.04, 0.222, -0.055],
    [0.105, 0.215, 0.06],
    [-0.115, 0.215, -0.065],
  ];
  for (const [fx, fy, fz] of fruitSpots) {
    const fr = add(basket, basketFruitGeo, basketItemMat, fx, fy, fz);
    fr.scale.set(1.12, 0.84, 0.96);
    fr.rotation.y = fx * 7;
    basketFruits.push(fr);
  }

  // Lantern (origin at hanging handle top, body hangs toward -Y)
  const lantern = new THREE.Group();
  lantern.scale.setScalar(1.24);
  bodyRoot.add(lantern);
  add(lantern, track(new THREE.CylinderGeometry(0.014, 0.014, 0.1, 6)), lanternFrameMat, 0, -0.05, 0);
  const lanternTop = add(lantern, track(new THREE.CylinderGeometry(0.06, 0.1, 0.055, 12)), lanternFrameMat, 0, -0.12, 0);
  const lanternGlass = add(lantern, track(new THREE.SphereGeometry(0.105, 16, 12)), lanternGlassMat, 0, -0.27, 0);
  lanternGlass.scale.set(1.0, 1.25, 1.0);
  lanternGlass.castShadow = false;
  add(lantern, track(new THREE.CylinderGeometry(0.1, 0.065, 0.055, 12)), lanternFrameMat, 0, -0.415, 0);
  const lanternCap = lanternTop;
  lanternCap.castShadow = false;
  // Hanging ring + slender vertical frame ribs caging the warm glass
  const lanternRing = add(lantern, track(new THREE.TorusGeometry(0.036, 0.011, 6, 14)), lanternFrameMat, 0, 0.002, 0);
  lanternRing.castShadow = false;
  for (let r = 0; r < 4; r++) {
    const rib = add(lantern, track(new THREE.TorusGeometry(0.112, 0.0095, 5, 18)), lanternFrameMat, 0, -0.27, 0);
    rib.scale.set(1, 1.16, 1);
    rib.rotation.y = (r * Math.PI) / 4;
    rib.castShadow = false;
  }
  // Warm additive halo
  const glowMat = mat(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: '#ffd678',
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })
  );
  const lanternGlowSprite = new THREE.Sprite(glowMat);
  lanternGlowSprite.position.set(0, -0.27, 0);
  lanternGlowSprite.scale.set(0.8, 0.8, 1);
  lantern.add(lanternGlowSprite);
  lanternGlass.renderOrder = 2;
  lanternGlowSprite.renderOrder = 3;

  // Coin (spinning gold coin)
  const coin = new THREE.Group();
  bodyRoot.add(coin);
  const coinMesh = add(coin, track(new THREE.CylinderGeometry(0.105, 0.105, 0.03, 28)), goldMat, 0, 0, 0);
  coinMesh.rotation.x = Math.PI / 2;
  add(coin, track(new THREE.TorusGeometry(0.066, 0.013, 8, 24)), goldMat, 0, 0, 0.017);
  add(coin, track(new THREE.TorusGeometry(0.066, 0.013, 8, 24)), goldMat, 0, 0, -0.017);
  const coinBossMat = mat(
    new THREE.MeshStandardMaterial({
      color: '#e3a51d',
      roughness: 0.3,
      metalness: 0.7,
      emissive: '#6b4e08',
      emissiveIntensity: 0.4,
    })
  );
  for (const side of [-1, 1] as const) {
    const boss = add(
      coin,
      track(new THREE.CylinderGeometry(0.048, 0.048, 0.014, 16)),
      coinBossMat,
      0,
      0,
      side * 0.024
    );
    boss.rotation.x = Math.PI / 2;
    boss.castShadow = false;
  }
  // coin spin handled via rotation.y on the group

  // Book with a stitched spine and a red ribbon bookmark
  const book = new THREE.Group();
  bodyRoot.add(book);
  add(book, track(new THREE.BoxGeometry(0.34, 0.26, 0.035)), bookCoverMat, 0, 0, -0.03);
  add(book, track(new THREE.BoxGeometry(0.34, 0.26, 0.035)), bookCoverMat, 0, 0, 0.03);
  add(book, track(new THREE.BoxGeometry(0.31, 0.23, 0.055)), bookPageMat, 0.01, 0, 0);
  const bookSpineMat = mat(new THREE.MeshStandardMaterial({ color: '#6a2a20', roughness: 0.8 }));
  add(book, track(new THREE.BoxGeometry(0.034, 0.268, 0.092)), bookSpineMat, -0.168, 0, 0);
  const ribbon = add(book, track(new THREE.BoxGeometry(0.034, 0.16, 0.008)), bandMat, 0.055, -0.185, 0.002);
  ribbon.castShadow = false;

  // Broom (origin at grip, bristles toward -Y)
  const broom = new THREE.Group();
  bodyRoot.add(broom);
  add(broom, track(new THREE.CylinderGeometry(0.026, 0.03, 1.15, 8)), woodMat, 0, 0.0, 0);
  const bristles = add(broom, track(new THREE.ConeGeometry(0.17, 0.4, 12)), strawDarkMat, 0, -0.74, 0);
  bristles.rotation.x = Math.PI;
  add(broom, track(new THREE.TorusGeometry(0.1, 0.02, 6, 16)), bandMat, 0, -0.56, 0);

  // Bag
  const bag = new THREE.Group();
  bodyRoot.add(bag);
  const bagBody = add(bag, track(new THREE.SphereGeometry(0.2, 16, 12)), bagMat, 0, 0, 0);
  bagBody.scale.set(1.0, 1.15, 0.72);
  add(bag, track(new THREE.CylinderGeometry(0.06, 0.1, 0.09, 10)), basketRimMat, 0, 0.23, 0);
  const bagStrap = add(bag, track(new THREE.TorusGeometry(0.15, 0.018, 6, 16, Math.PI)), basketRimMat, 0, 0.14, 0);
  bagStrap.rotation.x = 0.2;

  // Empty bayong (woven carry bag; origin at the top of the arched handle, body hangs toward -Y)
  const bayong = new THREE.Group();
  bodyRoot.add(bayong);
  const bayongBody = add(
    bayong,
    track(new THREE.CylinderGeometry(0.175, 0.138, 0.36, 18)),
    basketMat,
    0,
    -0.385,
    0
  );
  bayongBody.scale.set(1, 1, 0.7);
  // Dark open mouth so the bag clearly reads as empty
  const bayongMouthMat = mat(new THREE.MeshStandardMaterial({ color: '#2a1b10', roughness: 0.96 }));
  const bayongMouth = add(
    bayong,
    track(new THREE.CircleGeometry(0.162, 18)),
    bayongMouthMat,
    0,
    -0.203,
    0
  );
  bayongMouth.rotation.x = -Math.PI / 2;
  bayongMouth.scale.set(1, 0.7, 1);
  bayongMouth.castShadow = false;
  const bayongRim = add(bayong, track(new THREE.TorusGeometry(0.175, 0.022, 8, 24)), basketRimMat, 0, -0.205, 0);
  bayongRim.rotation.x = Math.PI / 2;
  bayongRim.scale.set(1, 0.7, 1);
  const bayongFoot = add(bayong, track(new THREE.TorusGeometry(0.138, 0.02, 6, 20)), basketRimMat, 0, -0.56, 0);
  bayongFoot.rotation.x = Math.PI / 2;
  bayongFoot.scale.set(1, 0.7, 1);
  // Woven horizontal bands around the body
  for (let b = 0; b < 3; b++) {
    const t = (b + 1) / 4;
    const rad = 0.175 + (0.138 - 0.175) * t + 0.006;
    const band = add(bayong, track(new THREE.TorusGeometry(rad, 0.011, 5, 20)), basketRimMat, 0, -0.21 - t * 0.35, 0);
    band.rotation.x = Math.PI / 2;
    band.scale.set(1, 0.7, 1);
    band.castShadow = false;
  }
  // Arched handle rising to the hand grip at origin
  const bayongHandle = add(bayong, track(new THREE.TorusGeometry(0.205, 0.019, 8, 22, Math.PI)), basketRimMat, 0, -0.205, 0);
  bayongHandle.castShadow = false;

  // Dirt clods when digging
  const dirtClods: THREE.Mesh[] = [];
  for (let i = 0; i < 6; i++) {
    const r = 0.04 + (i % 3) * 0.012;
    const clod = add(rig, track(new THREE.SphereGeometry(r, 8, 6)), dirtMat, 0, 0, 0);
    clod.castShadow = false;
    dirtClods.push(clod);
  }

  // Freshly turned soil patch on the ground right where the blade digs in
  const digPatch = new THREE.Group();
  digPatch.position.set(0.02, 0.026, 1.14);
  digPatch.visible = false;
  rig.add(digPatch);
  const holeMat = mat(new THREE.MeshStandardMaterial({ color: '#28180d', roughness: 0.98 }));
  const digHole = add(digPatch, track(new THREE.CircleGeometry(0.205, 22)), holeMat, 0, 0.007, 0);
  digHole.rotation.x = -Math.PI / 2;
  digHole.scale.set(1.16, 0.72, 1);
  digHole.castShadow = false;
  digHole.receiveShadow = false;
  const moundMat = mat(new THREE.MeshStandardMaterial({ color: '#5e3e25', roughness: 0.98 }));
  const digMound = add(
    digPatch,
    track(new THREE.TorusGeometry(0.212, 0.034, 7, 22)),
    moundMat,
    0,
    0.012,
    0
  );
  digMound.rotation.x = Math.PI / 2;
  digMound.scale.set(1.18, 0.74, 0.62);
  digMound.castShadow = false;
  digMound.receiveShadow = false;

  // ---------------------------------------------------------------- styles
  let lastStyleKey = '';
  const applyStyle = (style: CharacterStyle) => {
    const gender = (style.gender || 'neutral') as string;
    const ageGroup = (style.ageGroup || 'adult') as string;
    const key = `${style.skinTone}|${style.shirtColor}|${style.shortsColor}|${style.hat}|${style.hasGlasses ? 1 : 0}|${style.hasFreckles ? 1 : 0}|${gender}|${ageGroup}`;
    if (key === lastStyleKey) return;
    lastStyleKey = key;

    const setLifted = (m: THREE.MeshStandardMaterial, hex: string, lift: number) => {
      m.color.set(hex);
      m.emissive.copy(m.color).multiplyScalar(lift);
    };
    setLifted(skinMat, style.skinTone, 0.14);
    const shade = new THREE.Color(style.skinTone).multiplyScalar(0.8);
    skinShadeMat.color.copy(shade);
    skinShadeMat.emissive.copy(shade).multiplyScalar(0.08);
    setLifted(shirtMat, style.shirtColor, 0.09);
    setLifted(collarMat, style.shirtColor, 0.06);
    collarMat.color.multiplyScalar(0.86);
    setLifted(shortsMat, style.shortsColor, 0.08);
    shirtMat.roughness = 0.86;

    strawHat.visible = style.hat === 'straw';
    cap.visible = style.hat === 'cap';
    glasses.visible = style.hasGlasses;
    freckles.forEach((f) => {
      f.visible = style.hasFreckles;
    });

    // Gender/age presentation
    const isFemale = gender === 'female';
    const isChild = ageGroup === 'child';
    const isElder = ageGroup === 'elder';
    longHairBack.visible = isFemale;
    ponytail.visible = isFemale;
    hairBow.visible = isFemale;
    skirt.visible = isFemale;
    skirtHem.visible = isFemale;
    // Dress color follows shirt color for a cohesive look
    setLifted(skirtMat, style.shirtColor, 0.07);
    // Hair color cues by age
    if (isElder) {
      hairMat.color.set('#9a8f86');
      hairMat.emissive.set('#2a2622');
    } else if (isChild) {
      hairMat.color.set('#2a1c15');
      hairMat.emissive.set('#000000');
    } else {
      hairMat.color.set('#2a1c15');
      hairMat.emissive.set('#000000');
    }
    // Body proportions/scale by age (applied to the whole rig)
    const ageScale = isChild ? 0.78 : isElder ? 0.96 : 1.0;
    rig.scale.setScalar(ageScale);
    rig.position.y = 0;
  };

  // ---------------------------------------------------------------- face
  const updateFace = (
    scene: StoryScene,
    time: number,
    audioLevel: number,
    faceOverride?: CharacterExpression
  ) => {
    const expr = faceOverride ?? scene.expression;
    const talking = expr === 'talking';
    const talk = Math.max(0, Math.min(1, audioLevel * 2.3));

    const blinkPhase = (time + 0.35) % 3.6;
    const blinking = blinkPhase > 3.46;
    const closedHappy = expr === 'happy' || expr === 'sleeping';
    const sleepy = expr === 'tired' || expr === 'sad' || expr === 'sleeping';

    const eyeScaleBase = expr === 'surprised' ? 1.16 : sleepy ? 0.92 : 1.0;
    const eyeScaleY = expr === 'surprised' ? 1.14 : sleepy ? 0.84 : 1.0;

    for (const [eye, side] of [
      [eyeL, -1],
      [eyeR, 1],
    ] as Array<[EyeRefs, -1 | 1]>) {
      if (closedHappy) {
        eye.open.visible = false;
        eye.arc.visible = true;
        eye.lid.visible = false;
      } else if (blinking) {
        eye.open.visible = true;
        eye.arc.visible = false;
        eye.lid.visible = false;
        eye.open.scale.set(eyeScaleBase, 0.06, 1);
      } else {
        eye.open.visible = true;
        eye.arc.visible = false;
        eye.open.scale.set(eyeScaleBase, eyeScaleBase * eyeScaleY, 1);
        eye.lid.visible = sleepy;
        if (sleepy) {
          eye.lid.position.y = 0.055;
        }
      }
      // Gaze
      if (expr === 'talking') {
        eye.gaze.position.set(0, 0.004, 0.03);
      } else if (expr === 'tired') {
        eye.gaze.position.set(0, -0.012, 0.03);
      } else if (expr === 'surprised') {
        eye.gaze.position.set(0, 0.0, 0.034);
      } else if (expr === 'sad') {
        eye.gaze.position.set(0, -0.02, 0.03);
      } else {
        eye.gaze.position.set(0, 0, 0.03);
      }
      eye.gaze.position.x = 0;
      void side;
    }

    // Eyebrows
    let bl = 0.05;
    let br = -0.05;
    let by = 0.192;
    if (expr === 'tired' || expr === 'sad') {
      bl = 0.34;
      br = -0.34;
      by = 0.204;
    } else if (expr === 'determined') {
      bl = -0.3;
      br = 0.3;
      by = 0.174;
    } else if (expr === 'surprised') {
      bl = 0.04;
      br = -0.04;
      by = 0.244;
    } else if (expr === 'sleeping') {
      bl = 0.12;
      br = -0.12;
      by = 0.196;
    }
    browL.rotation.z = bl;
    browR.rotation.z = br;
    browL.position.y = by + Math.sin(time * 3.1 + 0.4) * 0.003;
    browR.position.y = by + Math.sin(time * 3.1 + 0.5) * 0.003;

    // Mouth
    let open = 0;
    let width = 1;
    let arc: 'none' | 'smile' | 'frown' = 'none';
    let arcScaleY = 1;

    if (expr === 'happy') {
      open = Math.max(0.46, talk * 0.9);
      width = 1.12;
    } else if (expr === 'talking') {
      open = talk;
      if (open < 0.14) arc = 'smile';
      width = 0.96;
    } else if (expr === 'tired') {
      open = 0.4 + talk * 0.45;
      width = 0.82;
    } else if (expr === 'surprised') {
      open = 0.86 + talk * 0.25;
      width = 0.74;
    } else if (expr === 'sad') {
      if (talk > 0.25) {
        open = talk * 0.55;
        width = 0.8;
      }
      arc = 'frown';
    } else if (expr === 'determined') {
      if (talk > 0.18) {
        open = talk * 0.7;
        width = 0.92;
      }
      arc = 'frown';
      arcScaleY = 0.5;
    } else {
      // sleeping
      open = talk * 0.5;
      width = 0.75;
    }

    const cavityVisible = open > 0.09;
    mouthCavity.visible = cavityVisible;
    if (cavityVisible) {
      mouthCavity.scale.set(
        0.9 * width,
        0.14 + open * 0.92,
        expr === 'surprised' ? 0.42 : 0.36
      );
      mouthCavity.position.y = -open * 0.035;
    }
    mouthTongue.visible = cavityVisible && open > 0.28 && expr !== 'surprised';
    if (mouthTongue.visible) {
      mouthTongue.scale.set(0.95 * width, 0.5, 0.5);
      mouthTongue.position.y = -0.04 - open * 0.055;
    }

    if (arc === 'none') {
      mouthArc.visible = false;
    } else {
      mouthArc.visible = true;
      if (arc === 'smile') {
        mouthArc.rotation.z = Math.PI;
        mouthArc.position.y = 0.058;
        mouthArc.scale.set(width, 1, 1);
      } else {
        mouthArc.rotation.z = 0;
        mouthArc.position.y = -0.036;
        mouthArc.scale.set(1.0, arcScaleY, 1);
      }
    }
  };

  // ---------------------------------------------------------------- props layout
  type PropName = 'shovel' | 'basket' | 'lantern' | 'coin' | 'book' | 'broom' | 'bag' | 'none';
  const resetProps = () => {
    shovel.visible = false;
    basket.visible = false;
    lantern.visible = false;
    bayong.visible = false;
    coin.visible = false;
    book.visible = false;
    broom.visible = false;
    bag.visible = false;
    dirtClods.forEach((d) => {
      d.visible = false;
    });
    bladeSoil.visible = false;
    digPatch.visible = false;
  };

  // Scratch objects reused every frame by the digging rig (no per-frame allocation)
  const _digBodyEuler = new THREE.Euler();
  const _digBodyQ = new THREE.Quaternion();
  const _digInvBodyQ = new THREE.Quaternion();
  const _digQYaw = new THREE.Quaternion();
  const _digQTilt = new THREE.Quaternion();
  const _digQRoll = new THREE.Quaternion();
  const _digQ = new THREE.Quaternion();
  const _digQBody = new THREE.Quaternion();
  const _digTop = new THREE.Vector3();
  const _digGripR = new THREE.Vector3();
  const _digGripL = new THREE.Vector3();

  // ---------------------------------------------------------------- update
  const update = (
    scene: StoryScene,
    style: CharacterStyle,
    time: number,
    audioLevel: number,
    animState?: CharacterAnimState
  ) => {
    applyStyle(style);
    resetProps();

    const pose = scene.pose;
    const prop: PropName = (scene.prop || 'none') as PropName;
    const breathe = Math.sin(time * 3.1);
    const isWalkHome = Boolean(animState?.walkHome);
    const isVendor = Boolean(animState?.vendorMode) && !isWalkHome;
    const hasBasket = prop === 'basket' && !isVendor && !isWalkHome;
    const isCarry = !isWalkHome && !isVendor && (pose === 'carrying' || hasBasket);
    const isDigging = !isWalkHome && pose === 'digging';
    const isWalking = !isWalkHome && pose === 'walking';
    const isCelebrating = !isWalkHome && pose === 'celebrating';
    const isWaving = !isWalkHome && pose === 'waving';
    const isThinking = !isWalkHome && pose === 'thinking';
    const isPointing = !isWalkHome && pose === 'pointing';
    let walkSettle = 0;

    // Reset root/body transforms
    rig.position.set(0, 0, 0);
    rig.rotation.set(0, 0, 0);
    bodyRoot.position.set(0, HIP_Y + breathe * 0.012, 0);
    bodyRoot.rotation.set(0, 0, 0);
    headPivot.rotation.set(0, 0, 0);
    head.rotation.set(0, 0, 0);
    legL.leg.rotation.set(0, 0, 0);
    legR.leg.rotation.set(0, 0, 0);
    legL.knee.rotation.set(0, 0, 0);
    legR.knee.rotation.set(0, 0, 0);
    legL.foot.rotation.x = 0;
    legR.foot.rotation.x = 0;
    legL.leg.position.x = -0.185;
    legR.leg.position.x = 0.185;

    // Default relaxed hand targets (body-local) + elbow hints
    const handLTarget = new THREE.Vector3(-0.49, -0.05, 0.1 + breathe * 0.01);
    const handRTarget = new THREE.Vector3(0.49, -0.06, 0.1 - breathe * 0.01);
    const hintL = new THREE.Vector3(-0.9, -0.45, -0.3);
    const hintR = new THREE.Vector3(0.9, -0.45, -0.3);

    let headTiltX = 0;
    let headTiltZ = 0;
    let headTurnY = Math.sin(time * 1.7) * 0.035;

    // ------------------------------------------------------------ poses
    if (isWalkHome) {
      // Real planted-foot walk cycle: the stance foot moves backward in rig
      // space exactly as fast as the rig advances in the world, so it never
      // slides; the arms carry a lantern (left) and an empty bayong (right).
      const phase = animState?.walkPhase ?? 0;
      const arriveRaw = Math.max(0, Math.min(1, animState?.walkArrive ?? 0));
      const settle = arriveRaw * arriveRaw * (3 - 2 * arriveRaw);
      walkSettle = settle;
      const damp = 1 - settle;
      const strideU = (((phase / (Math.PI * 2)) % 1) + 1) % 1;
      // Hips ride highest over each mid-stance and lowest in double support.
      const bobHigh = Math.cos(4 * Math.PI * (strideU - WALK_STANCE_FRAC * 0.5));
      const walkBodyY = 0.878 + 0.018 * bobHigh;
      const bodyY = walkBodyY + (0.94 - walkBodyY) * settle;
      bodyRoot.position.set(0, bodyY, 0);
      bodyRoot.rotation.set(
        0.075 * damp,
        0.035 * Math.sin(phase) * damp,
        0.022 * Math.sin(phase) * damp
      );
      headTiltX = -0.035 * damp - 0.015 * settle;
      headTiltZ = -0.02 * Math.sin(phase) * damp + 0.025 * settle;
      // On arrival he turns his face toward the close three-quarter camera (his left).
      headTurnY = 0.03 * damp - 0.34 * settle;

      const strideLeg = (offset: number) => {
        const u = (((strideU + offset) % 1) + 1) % 1;
        if (u < WALK_STANCE_FRAC) {
          const k = u / WALK_STANCE_FRAC;
          return { z: WALK_HALF_STEP * (1 - 2 * k), lift: 0, toe: 0 };
        }
        const v = (u - WALK_STANCE_FRAC) / (1 - WALK_STANCE_FRAC);
        const e = v * v * (3 - 2 * v);
        const s = Math.sin(Math.PI * v);
        return { z: WALK_HALF_STEP * (-1 + 2 * e), lift: s * 0.155, toe: s * 0.22 };
      };
      const plantWalkLeg = (
        legRef: { leg: THREE.Group; knee: THREE.Group; foot: THREE.Group },
        side: -1 | 1,
        foot: { z: number; lift: number; toe: number },
        settledZ: number
      ) => {
        const fz = foot.z + (settledZ - foot.z) * settle;
        const fy = WALK_FOOT_Y + foot.lift * damp;
        const toe = foot.toe * damp;
        const rootY = bodyY - 0.15;
        legRef.leg.position.set(side * 0.185, rootY, 0);
        let vy = fy - rootY;
        let vz = fz;
        const raw = Math.hypot(vy, vz);
        const d = Math.max(Math.abs(WALK_THIGH - WALK_SHIN) + 0.02, Math.min(WALK_THIGH + WALK_SHIN - 0.004, raw));
        const k = d / Math.max(1e-5, raw);
        vy *= k;
        vz *= k;
        const phiT = Math.atan2(vz, -vy);
        const alpha = Math.acos(
          Math.max(-1, Math.min(1, (WALK_THIGH * WALK_THIGH + d * d - WALK_SHIN * WALK_SHIN) / (2 * WALK_THIGH * d)))
        );
        const beta = Math.acos(
          Math.max(-1, Math.min(1, (WALK_SHIN * WALK_SHIN + d * d - WALK_THIGH * WALK_THIGH) / (2 * WALK_SHIN * d)))
        );
        legRef.leg.rotation.set(-(phiT + alpha), 0, 0);
        legRef.knee.rotation.x = alpha + beta;
        legRef.foot.rotation.x = -(legRef.leg.rotation.x + legRef.knee.rotation.x) + toe;
      };
      plantWalkLeg(legL, -1, strideLeg(0), 0.065);
      plantWalkLeg(legR, 1, strideLeg(0.5), -0.045);

      // Carry targets swing gently opposite the legs; on arrival both arms settle.
      const stepLift = Math.abs(Math.sin(phase)) * 0.012;
      handLTarget.set(-0.5, 0.11 + stepLift * damp, 0.255 - 0.075 * Math.cos(phase) * damp);
      handLTarget.lerp(new THREE.Vector3(-0.525, 0.08, 0.3), settle);
      handRTarget.set(0.49, 0.095 + stepLift * damp, 0.155 + 0.095 * Math.cos(phase) * damp);
      handRTarget.lerp(new THREE.Vector3(0.515, 0.065, 0.17), settle);
      hintL.set(-0.9, -0.38, -0.35);
      hintR.set(0.9, -0.4, -0.35);
    } else if (isDigging) {
      const digU = (((time / DIG_CYCLE) % 1) + 1) % 1;
      const dp = sampleDigPose(digU);
      const twistY = dp.yaw * 0.3;
      bodyRoot.position.set(0, dp.bodyY, 0);
      bodyRoot.rotation.set(dp.lean, twistY, 0);
      // Keep his face readable while the torso pitches forward over the soil
      headTiltX = 0.08 - dp.lean * 0.62;
      headTiltZ = -0.025;
      headTurnY = dp.yaw * 0.25;

      // Planted feet: 2-bone leg IK from the lowered hip down to fixed feet
      const FOOT_Y = 0.1;
      const FOOT_Z = 0.02;
      const THIGH = 0.34;
      const SHIN = 0.36;
      const plantLeg = (
        legRef: { leg: THREE.Group; knee: THREE.Group; foot: THREE.Group },
        side: -1 | 1
      ) => {
        legRef.leg.position.set(side * 0.185, dp.bodyY - 0.15, 0);
        let vy = FOOT_Y - legRef.leg.position.y;
        let vz = FOOT_Z;
        const raw = Math.hypot(vy, vz);
        const d = Math.max(Math.abs(THIGH - SHIN) + 0.02, Math.min(THIGH + SHIN - 0.005, raw));
        const k = d / Math.max(1e-5, raw);
        vy *= k;
        vz *= k;
        const phiT = Math.atan2(vz, -vy);
        const alpha = Math.acos(
          Math.max(-1, Math.min(1, (THIGH * THIGH + d * d - SHIN * SHIN) / (2 * THIGH * d)))
        );
        const beta = Math.acos(
          Math.max(-1, Math.min(1, (SHIN * SHIN + d * d - THIGH * THIGH) / (2 * SHIN * d)))
        );
        legRef.leg.rotation.set(-(phiT + alpha), 0, 0);
        legRef.knee.rotation.x = alpha + beta;
        // Cancel the chain rotation so the sole stays flat on the ground
        legRef.foot.rotation.x = -(legRef.leg.rotation.x + legRef.knee.rotation.x);
      };
      plantLeg(legL, -1);
      plantLeg(legR, 1);

      // Body-space T-grip pose + rig-space shaft orientation (yaw * tilt * roll)
      _digBodyEuler.set(dp.lean, twistY, 0, 'XYZ');
      _digBodyQ.setFromEuler(_digBodyEuler);
      _digInvBodyQ.copy(_digBodyQ).invert();
      _digQYaw.setFromAxisAngle(UP_AXIS, dp.yaw);
      _digQTilt.setFromAxisAngle(RIGHT_AXIS, -dp.phi);
      _digQRoll.setFromAxisAngle(UP_AXIS, dp.roll);
      _digQ.copy(_digQYaw).multiply(_digQTilt).multiply(_digQRoll);
      _digQBody.copy(_digInvBodyQ).multiply(_digQ);
      _digTop.set(dp.topX, dp.topY, dp.topZ);

      // Shovel is a child of bodyRoot: local position = T-grip, local orientation = qBody
      shovel.position.copy(_digTop);
      shovel.quaternion.copy(_digQBody);

      // Both hands grip the wooden T-bar (right hand on the right collar, left hand on the left)
      _digGripR.set(0.1, 0, 0).applyQuaternion(_digQBody).add(_digTop);
      _digGripL.set(-0.1, 0, 0).applyQuaternion(_digQBody).add(_digTop);
      handRTarget.copy(_digGripR);
      handLTarget.copy(_digGripL);
      hintR.set(0.95, -0.45, -0.2);
      hintL.set(-0.95, -0.45, -0.2);

      if (prop === 'shovel') {
        // Soil loads onto the blade after the bite and slides off during the dump
        const soilGrow = smoothStep01((digU - 0.31) / 0.13);
        const soilDrop = 1 - smoothStep01((digU - 0.79) / 0.045);
        const soilScale = soilGrow * soilDrop;
        bladeSoil.visible = soilScale > 0.02;
        bladeSoil.scale.setScalar(Math.max(0.001, soilScale));
        digPatch.visible = true;
      }
    } else if (isCarry) {
      const sway = Math.sin(time * 3.1) * 0.008;
      bodyRoot.rotation.x = 0.035 + sway;
      handLTarget.set(-0.235, 0.285 + sway, 0.44);
      handRTarget.set(0.235, 0.285 + sway, 0.44);
      hintL.set(-0.95, -0.25, -0.3);
      hintR.set(0.95, -0.25, -0.3);
      headTiltX = 0.02;
    } else if (isWalking) {
      const phase = time * 7.0;
      const s = Math.sin(phase);
      const bob = -Math.abs(Math.sin(phase)) * 0.045;
      bodyRoot.position.y = HIP_Y + bob + breathe * 0.006;
      bodyRoot.rotation.x = 0.055;
      bodyRoot.rotation.z = s * 0.028;
      headTiltX = -0.03;
      headTiltZ = -s * 0.02;
      headTurnY = 0.03;

      legR.leg.rotation.x = -s * 0.52;
      legL.leg.rotation.x = s * 0.52;
      legR.knee.rotation.x = Math.max(0, s) * 0.68 + 0.08;
      legL.knee.rotation.x = Math.max(0, -s) * 0.68 + 0.08;
      legR.foot.rotation.x = s * 0.3;
      legL.foot.rotation.x = -s * 0.3;

      handRTarget.set(0.45, -0.08 + Math.abs(s) * 0.03, 0.11 + s * 0.27);
      handLTarget.set(-0.45, -0.08 + Math.abs(s) * 0.03, 0.11 - s * 0.27);
      hintR.set(0.9, -0.5, -0.3);
      hintL.set(-0.9, -0.5, -0.3);
    } else if (isWaving) {
      const wave = Math.sin(time * 9.0);
      const wave2 = Math.sin(time * 4.5);
      handRTarget.set(0.7 + wave * 0.13, 0.89 + wave2 * 0.04, 0.2);
      hintR.set(0.85, 0.15, -0.3);
      hintL.set(-0.9, -0.45, -0.3);
      bodyRoot.rotation.z = wave2 * 0.028;
      bodyRoot.rotation.x = -0.015;
      headTiltZ = 0.05 + wave2 * 0.03;
      headTiltX = -0.01;
      headTurnY = 0.04;
    } else if (isCelebrating) {
      const bounce = Math.sin(time * 11.0);
      const jumpPhase = Math.abs(Math.sin(time * 7.5));
      rig.position.y = jumpPhase * 0.33;
      const air = jumpPhase;
      legL.knee.rotation.x = 0.1 + air * 0.32;
      legR.knee.rotation.x = 0.1 + air * 0.32;
      legL.leg.rotation.x = -0.08 - air * 0.12;
      legR.leg.rotation.x = -0.08 - air * 0.12;
      legL.leg.rotation.z = -0.06;
      legR.leg.rotation.z = 0.06;
      legL.foot.rotation.x = 0.12;
      legR.foot.rotation.x = 0.12;

      handLTarget.set(-0.6 - air * 0.05, 0.92 + bounce * 0.05 + air * 0.08, 0.16);
      handRTarget.set(0.6 + air * 0.05, 0.92 - bounce * 0.05 + air * 0.08, 0.16);
      hintL.set(-0.95, 0.15, -0.3);
      hintR.set(0.95, 0.15, -0.3);
      bodyRoot.rotation.x = -0.04;
      headTiltX = -0.07 - air * 0.04;
      headTiltZ = bounce * 0.025;
      headTurnY = 0;
    } else if (isThinking) {
      bodyRoot.rotation.x = -0.015;
      bodyRoot.rotation.z = -0.02;
      headTiltZ = 0.1 + Math.sin(time * 2.2) * 0.02;
      headTiltX = -0.04;
      headTurnY = -0.05;
      // Left hand to chin
      handLTarget.set(-0.1, 0.7, 0.395);
      hintL.set(-0.75, -0.55, 0.15);
      if (prop === 'shovel') {
        handRTarget.set(0.44, 0.34, 0.24);
        hintR.set(0.9, -0.5, -0.3);
      } else {
        handRTarget.set(0.4, -0.02, 0.2);
        hintR.set(0.9, -0.45, -0.3);
      }
      legL.leg.rotation.z = -0.055;
      legR.leg.rotation.z = 0.05;
      legL.knee.rotation.x = 0.06;
      legR.knee.rotation.x = 0.05;
      thoughts.visible = true;
      thoughts.position.y = Math.sin(time * 2.4) * 0.03;
    } else if (isPointing) {
      handRTarget.set(0.9, 0.36 + Math.sin(time * 4.0) * 0.02, 0.5);
      hintR.set(0.5, -0.8, -0.3);
      bodyRoot.rotation.y = -0.07;
      bodyRoot.rotation.x = 0.02;
      headTurnY = 0.2;
      headTiltZ = -0.045;
      headTiltX = 0;
      legL.leg.rotation.z = -0.04;
      legR.leg.rotation.z = 0.04;
    }

    // Lantern is always held up at hip height on the left side so the warm glow reads clearly
    if (prop === 'lantern' && !isWalkHome && !isCarry && !isCelebrating && !isThinking && !isDigging) {
      handLTarget.set(-0.54, 0.1 + Math.sin(time * 3.1) * 0.02, 0.33);
      hintL.set(-0.9, -0.42, -0.3);
    }

    // Prop-driven arm / placement overrides for idle poses
    if (!isWalkHome && !isDigging && !isCarry && !isCelebrating && !isWaving && !isThinking && !isPointing) {
      if (prop === 'coin') {
        handRTarget.set(0.44, 0.1, 0.3);
        hintR.set(0.9, -0.5, -0.2);
      } else if (prop === 'book') {
        handLTarget.set(-0.23, 0.32, 0.43);
        handRTarget.set(0.23, 0.32, 0.43);
        hintL.set(-0.95, -0.25, -0.3);
        hintR.set(0.95, -0.25, -0.3);
      } else if (prop === 'broom') {
        handRTarget.set(0.42, -0.05, 0.3);
        handLTarget.set(0.08, 0.22, 0.36);
        hintR.set(0.95, -0.4, -0.3);
        hintL.set(-0.7, -0.6, -0.2);
      } else if (prop === 'bag') {
        handLTarget.set(-0.47, -0.03, 0.14);
        hintL.set(-0.9, -0.45, -0.3);
      } else if (prop === 'shovel') {
        handRTarget.set(0.44, 0.34, 0.24);
        hintR.set(0.9, -0.5, -0.3);
      }
    }

    // Market vendor behind the counter: hands rest on the counter (or reach to trade).
    if (isVendor && !isCelebrating && !isWaving && !isThinking && !isPointing && !isDigging) {
      const rr = Math.max(0, Math.min(1, animState?.vendorReachRight ?? 0));
      const rl = Math.max(0, Math.min(1, animState?.vendorReachLeft ?? 0));
      handLTarget.set(-0.34, 0.08 + breathe * 0.012, 0.5).lerp(new THREE.Vector3(-0.12, 0.36, 0.62), rl);
      handRTarget.set(0.34, 0.08 + breathe * 0.012, 0.5).lerp(new THREE.Vector3(0.5, 0.36, 0.62), rr);
      hintL.set(-0.95, -0.35, -0.25);
      hintR.set(0.95, -0.35, -0.25);
    }

    // Solve arms and apply
    const solL = solveArm(SHOULDER_L, handLTarget, hintL);
    const solR = solveArm(SHOULDER_R, handRTarget, hintR);
    applyArmIk(armL, solL);
    applyArmIk(armR, solR);

    // Slight head bob in all poses
    const headBob = Math.sin(time * 3.1 + 0.5) * 0.003;
    headPivot.rotation.set(headTiltX + headBob, headTurnY, headTiltZ);
    head.position.set(0, 0, 0);

    // ------------------------------------------------------------ props
    if (isWalkHome) {
      // Walk-home always carries the glowing lantern and the empty bayong.
      lantern.visible = true;
      bayong.visible = true;
      const lvl = Math.max(0.05, Math.min(1, animState?.lanternGlow ?? 1));
      const wp = animState?.walkPhase ?? 0;
      const damp = 1 - walkSettle;
      lantern.position.copy(solL.handPos);
      lantern.position.y -= 0.005;
      lantern.rotation.set(
        (0.1 * Math.sin(wp * 2) + 0.03) * damp + 0.015,
        0,
        0.07 * Math.sin(wp) * damp
      );
      lanternGlassMat.color.set(lvl > 0.35 ? '#ffe17d' : '#8f8776');
      lanternGlassMat.emissiveIntensity = 0.25 + lvl * 2.2;
      glowMat.opacity = 0.12 + lvl * 0.5;
      lanternGlowSprite.scale.setScalar(0.5 + lvl * 0.34);
      bayong.position.copy(solR.handPos);
      bayong.position.y -= 0.005;
      bayong.rotation.set(
        (0.07 * Math.sin(wp * 2) + 0.02) * damp + 0.01,
        0.05 * damp,
        0.045 * Math.sin(wp) * damp
      );
    } else if (prop === 'shovel') {
      shovel.visible = true;
      if (isDigging) {
        // Transform already placed by the digging rig above
      } else if (isThinking) {
        shovel.position.copy(solR.handPos);
        shovel.rotation.set(-0.4, 0, 0.12);
      } else {
        shovel.position.copy(solR.handPos);
        shovel.rotation.set(-0.36, 0, 0.1);
      }
    } else if (prop === 'basket' && !isVendor) {
      // Basket stays visible while the goods are being carried / sold out.
      basket.visible = true;
      basket.position.set(0, 0.275, 0.455);
      basket.rotation.set(0, 0, 0);
      const fill = Math.max(0, Math.min(1, animState?.basketFill ?? 1));
      const count = basketFruits.length;
      for (let i = 0; i < count; i++) {
        const segStart = i / count;
        const segEnd = (i + 1) / count;
        const s = Math.max(0, Math.min(1, (fill - segStart) / (segEnd - segStart)));
        const fr = basketFruits[i];
        fr.visible = s > 0.02;
        fr.scale.set(1.12 * s, 0.84 * s, 0.96 * s);
      }
      if (animState?.basketItemColor) {
        basketItemMat.color.set(animState.basketItemColor);
        basketItemMat.emissive.copy(basketItemMat.color).multiplyScalar(0.2);
      }
    } else if (prop === 'lantern') {
      lantern.visible = true;
      const lvl = Math.max(0.05, Math.min(1, animState?.lanternGlow ?? 1));
      lantern.position.copy(solL.handPos);
      lantern.position.y -= 0.01;
      lantern.rotation.set(Math.cos(time * 3.2) * 0.05, 0, Math.sin(time * 3.5) * 0.13);
      lanternGlassMat.color.set(lvl > 0.35 ? '#ffe17d' : '#8f8776');
      lanternGlassMat.emissiveIntensity = 0.25 + lvl * 2.2;
      glowMat.opacity = 0.12 + lvl * 0.5;
      lanternGlowSprite.scale.setScalar(0.5 + lvl * 0.34);
    } else if (prop === 'coin') {
      coin.visible = true;
      coin.position.copy(solR.handPos);
      coin.position.y += 0.11 + Math.sin(time * 5.0) * 0.02;
      coin.position.z += 0.1;
      coin.rotation.y = time * 5.2;
      coin.scale.setScalar(1.0);
    } else if (prop === 'book') {
      book.visible = true;
      book.position.set(0, 0.385 + breathe * 0.004, 0.45);
      book.rotation.set(-0.58, 0, 0);
      book.scale.setScalar(1.05);
    } else if (prop === 'broom') {
      broom.visible = true;
      broom.position.copy(solR.handPos);
      broom.position.y -= 0.1;
      broom.rotation.set(-0.2 + Math.sin(time * 5.0) * 0.07, 0.08, 0.18 + Math.sin(time * 5.0) * 0.06);
    } else if (prop === 'bag') {
      bag.visible = true;
      bag.position.copy(solL.handPos);
      bag.position.y -= 0.24;
      bag.position.z += 0.02;
      bag.rotation.set(0.06, 0.2, -0.08 + Math.sin(time * 3.3) * 0.04);
    }

    // Soil clods flicked off the blade during the dump/flick part of each stroke
    if (isDigging && prop === 'shovel') {
      for (let i = 0; i < dirtClods.length; i++) {
        const clod = dirtClods[i];
        const tLaunch = (0.798 + i * 0.0075) * DIG_CYCLE;
        const tau = (((time - tLaunch) % DIG_CYCLE) + DIG_CYCLE) % DIG_CYCLE;
        const x0 = 0.26 + (i % 3) * 0.055;
        const y0 = 0.3 + (i % 2) * 0.035;
        const z0 = 1.19 + ((i + 1) % 2) * 0.045;
        const vx = 0.45 + (i % 3) * 0.12;
        const vy = 0.06 + (i % 2) * 0.09;
        const vz = 0.02 + ((i + 1) % 3) * 0.05;
        const grav = 7.6 + (i % 3) * 0.7;
        const groundY = 0.035;
        const fallDur = (vy + Math.sqrt(vy * vy + 2 * grav * (y0 - groundY))) / grav;
        if (tau > fallDur) continue;
        const y = y0 + vy * tau - 0.5 * grav * tau * tau;
        clod.visible = true;
        clod.position.set(x0 + vx * tau, Math.max(groundY, y), z0 + vz * tau);
        clod.rotation.set(tau * 9 + i, tau * 7, tau * 5 + i * 2);
        const fade = Math.max(0, Math.min(1, (fallDur - tau) / 0.06));
        const grow = Math.min(1, tau / 0.025);
        clod.scale.setScalar((0.35 + 1.05 * fade) * (0.45 + 0.55 * grow));
      }
    }

    // Sweat drops (animated sliding down the temple)
    const sweatOn = Boolean(scene.sweatDrops);
    for (let i = 0; i < sweatDrops.length; i++) {
      const d = sweatDrops[i];
      d.visible = sweatOn;
      if (sweatOn) {
        const baseY = i === 0 ? 0.13 : 0.07;
        const drop = (time * 0.42 + i * 0.37) % 1;
        d.position.y = baseY - drop * 0.24;
        d.position.x = (i === 0 ? -0.425 : 0.405) + drop * (i === 0 ? -0.02 : 0.02);
        d.scale.y = 1.2 * (1 - drop * 0.25);
      }
    }

    // Thoughts only while thinking
    if (!isThinking) thoughts.visible = false;

    // ------------------------------------------------------------ facial highlights
    updateFace(scene, time, audioLevel, animState?.faceExpression);
  };

  return {
    group,
    update,
    dispose: () => {
      disposableTex.forEach((t) => t.dispose());
      disposableGeos.forEach((g) => g.dispose());
      disposableMats.forEach((m) => m.dispose());
    },
  };
}
