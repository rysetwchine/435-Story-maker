import { CharacterStyle, StoryScene } from '../types/story';

export const CUTOUT_WIDTH = 512;
export const CUTOUT_HEIGHT = 640;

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

/**
 * Draws the expressive flat 2D cartoon cutout character onto a transparent canvas.
 * The feet rest near y = CUTOUT_HEIGHT - 12 so the Three.js plane sits flush on y = 0.
 */
export interface CutoutAnimState {
  basketFill?: number;
  basketItemColor?: string;
  lanternGlow?: number;
}

export function drawCharacterCutout(
  ctx: CanvasRenderingContext2D,
  scene: StoryScene,
  style: CharacterStyle,
  globalTime: number,
  audioLevel: number,
  animState?: CutoutAnimState
): void {
  ctx.clearRect(0, 0, CUTOUT_WIDTH, CUTOUT_HEIGHT);

  const outline = '#24170f';
  const isWalking = scene.pose === 'walking' || scene.pose === 'carrying';
  const isDigging = scene.pose === 'digging';
  const isCelebrating = scene.pose === 'celebrating';
  const isWaving = scene.pose === 'waving';
  const isThinking = scene.pose === 'thinking';
  const isPointing = scene.pose === 'pointing';

  const breathe = Math.sin(globalTime * 3.1) * 5;
  const jumpOffset = isCelebrating ? -Math.abs(Math.sin(globalTime * 7.5)) * 42 : 0;
  const walkBob = isWalking ? -Math.abs(Math.sin(globalTime * 7.0)) * 11 : 0;
  const digCycle = isDigging ? Math.sin(globalTime * 4.2) : 0;
  const bodyTilt = isDigging
    ? 0.13 + digCycle * 0.055
    : isWalking
      ? Math.sin(globalTime * 7.0) * 0.04
      : isThinking
        ? -0.05
        : Math.sin(globalTime * 1.8) * 0.024;

  ctx.save();
  ctx.translate(CUTOUT_WIDTH / 2, CUTOUT_HEIGHT - 18 + jumpOffset + walkBob);
  ctx.scale(1.06, 1.06);

  // Legs
  const drawLeg = (side: -1 | 1, stride: number) => {
    const hipX = side * 44;
    const hipY = -126 + breathe * 0.25;
    const footX = side * 52 + stride * 32;
    const footY = stride !== 0 ? -Math.max(0, Math.abs(stride) * 16) : 0;
    const kneeX = (hipX + footX) / 2 + side * 8;
    const kneeY = (hipY + footY) / 2;

    ctx.strokeStyle = outline;
    ctx.lineWidth = 22;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(hipX, hipY);
    ctx.quadraticCurveTo(kneeX, kneeY, footX, footY - 12);
    ctx.stroke();

    ctx.strokeStyle = style.skinTone;
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(hipX, hipY);
    ctx.quadraticCurveTo(kneeX, kneeY, footX, footY - 12);
    ctx.stroke();

    ctx.fillStyle = '#5c3c24';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.ellipse(footX + side * 12, footY - 6, 26, 13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  };

  const strideLeft = isWalking ? Math.sin(globalTime * 7.0) : 0;
  const strideRight = isWalking ? -Math.sin(globalTime * 7.0) : 0;
  drawLeg(-1, strideLeft);
  drawLeg(1, strideRight);

  // Torso pivot
  ctx.translate(0, -128 + breathe * 0.35);
  ctx.rotate(bodyTilt);

  // Shorts
  ctx.fillStyle = style.shortsColor;
  ctx.strokeStyle = outline;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(-76, -68);
  ctx.lineTo(76, -68);
  ctx.lineTo(84, 16);
  ctx.lineTo(6, 16);
  ctx.lineTo(0, -18);
  ctx.lineTo(-6, 16);
  ctx.lineTo(-84, 16);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Woven tunic shirt
  ctx.fillStyle = style.shirtColor;
  ctx.beginPath();
  ctx.moveTo(-64, -220);
  ctx.quadraticCurveTo(0, -238, 64, -220);
  ctx.lineTo(80, -64);
  ctx.quadraticCurveTo(0, -48, -80, -64);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Cross-hatch woven texture
  ctx.save();
  ctx.clip();
  ctx.strokeStyle = 'rgba(48, 28, 14, 0.16)';
  ctx.lineWidth = 2.5;
  for (let i = -100; i <= 100; i += 18) {
    ctx.beginPath();
    ctx.moveTo(i, -240);
    ctx.lineTo(i - 22, -40);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-100, -240 + i + 100);
    ctx.lineTo(100, -230 + i + 100);
    ctx.stroke();
  }
  ctx.fillStyle = style.skinTone;
  ctx.strokeStyle = outline;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.ellipse(0, -218, 26, 18, 0, 0, Math.PI);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Flying dirt clods when digging
  if (scene.prop === 'shovel' && isDigging && digCycle > 0.25) {
    ctx.save();
    ctx.fillStyle = '#75502f';
    for (let i = 0; i < 4; i++) {
      const p = (globalTime * 4.2 + i * 0.25) % 1;
      const cx = 62 + p * 40 * (i % 2 === 0 ? 1 : -0.6);
      const cy = 105 - Math.sin(p * Math.PI) * 34;
      ctx.beginPath();
      ctx.arc(cx, cy, 4 + (i % 2) * 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  const drawArm = (sx: number, sy: number, ex: number, ey: number, hx: number, hy: number) => {
    ctx.strokeStyle = outline;
    ctx.lineWidth = 20;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, ey);
    ctx.lineTo(hx, hy);
    ctx.stroke();

    ctx.strokeStyle = style.skinTone;
    ctx.lineWidth = 12;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, ey);
    ctx.lineTo(hx, hy);
    ctx.stroke();

    ctx.fillStyle = style.skinTone;
    ctx.strokeStyle = outline;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(hx, hy, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  };

  let lHand = { x: -46, y: -62 };
  let rHand = { x: 46, y: -62 };
  let lElbow = { x: -96, y: -120 };
  let rElbow = { x: 96, y: -120 };

  if (isDigging) {
    const dy = digCycle * 18;
    lElbow = { x: -82, y: -126 + dy * 0.4 };
    lHand = { x: 18, y: -88 + dy };
    rElbow = { x: 86, y: -138 + dy * 0.4 };
    rHand = { x: 42, y: -56 + dy };
  } else if (isWaving) {
    lElbow = { x: -96, y: -126 };
    lHand = { x: -74, y: -66 };
    const wave = Math.sin(globalTime * 9) * 28;
    rElbow = { x: 102, y: -195 };
    rHand = { x: 126 + wave, y: -275 };
  } else if (isCelebrating) {
    const bounce = Math.sin(globalTime * 11) * 14;
    lElbow = { x: -102, y: -215 };
    lHand = { x: -116, y: -292 + bounce };
    rElbow = { x: 102, y: -215 };
    rHand = { x: 116, y: -292 - bounce };
  } else if (isThinking) {
    lElbow = { x: -92, y: -118 };
    lHand = { x: -24, y: -96 };
    rElbow = { x: 96, y: -175 };
    rHand = { x: 44, y: -238 };
  } else if (isPointing) {
    lElbow = { x: -96, y: -122 };
    lHand = { x: -64, y: -68 };
    rElbow = { x: 108, y: -182 };
    rHand = { x: 158, y: -192 + Math.sin(globalTime * 4) * 5 };
  } else if (isWalking) {
    const sw = Math.sin(globalTime * 7) * 24;
    lElbow = { x: -86, y: -136 };
    lHand = { x: -70 - sw * 0.6, y: -74 + Math.abs(sw) * 0.25 };
    rElbow = { x: 86, y: -136 };
    rHand = { x: 70 + sw * 0.6, y: -74 + Math.abs(sw) * 0.25 };
  } else if (scene.pose === 'carrying') {
    lElbow = { x: -92, y: -118 };
    lHand = { x: -46, y: -72 };
    rElbow = { x: 92, y: -118 };
    rHand = { x: 46, y: -72 };
  }

  // Props
  if (scene.prop === 'shovel') {
    ctx.save();
    const angle = isDigging ? -0.18 + digCycle * 0.08 : -0.12;
    ctx.translate(rHand.x - 10, rHand.y - 30);
    ctx.rotate(angle);
    ctx.fillStyle = '#9c6334';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 4.5;
    drawRoundedRect(ctx, -7, -110, 14, 210, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#cfd7df';
    ctx.beginPath();
    ctx.moveTo(-26, 86);
    ctx.lineTo(26, 86);
    ctx.lineTo(22, 134);
    ctx.quadraticCurveTo(0, 162, -22, 134);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-12, 96);
    ctx.lineTo(-10, 128);
    ctx.stroke();
    ctx.restore();
  } else if (scene.prop === 'basket') {
    const fill = Math.max(0, Math.min(1, animState?.basketFill ?? 1));
    const itemColor = animState?.basketItemColor || '#f5a623';
    const items: Array<[number, number]> = [
      [-28, -22],
      [-6, -30],
      [18, -26],
      [34, -18],
    ];
    ctx.save();
    ctx.translate(0, -68);
    ctx.fillStyle = itemColor;
    ctx.strokeStyle = outline;
    ctx.lineWidth = 3.5;
    // Pop/shrink items progressively from right-to-left as fill moves 1 -> 0
    const count = items.length;
    for (let idx = 0; idx < count; idx++) {
      const [mx, my] = items[idx];
      const segStart = idx / count;
      const segEnd = (idx + 1) / count;
      const itemScale = Math.max(0, Math.min(1, (fill - segStart) / (segEnd - segStart)));
      if (itemScale <= 0.02) continue;
      ctx.save();
      ctx.translate(mx, my + (1 - itemScale) * 14);
      ctx.scale(itemScale, itemScale);
      ctx.beginPath();
      ctx.ellipse(0, 0, 17, 13, 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = '#c88d4b';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(-54, -16);
    ctx.lineTo(54, -16);
    ctx.lineTo(38, 34);
    ctx.lineTo(-38, 34);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Dark inner rim shadow when basket is empty so emptiness reads clearly
    if (fill < 0.25) {
      ctx.fillStyle = `rgba(58, 34, 15, ${(1 - fill * 4) * 0.65})`;
      ctx.beginPath();
      ctx.ellipse(0, -16, 48, 9, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = '#8b5723';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-48, 2);
    ctx.lineTo(48, 2);
    ctx.moveTo(-42, 18);
    ctx.lineTo(42, 18);
    ctx.stroke();
    ctx.restore();
  } else if (scene.prop === 'lantern') {
    const glowLvl = Math.max(0.08, Math.min(1, animState?.lanternGlow ?? 1));
    ctx.save();
    ctx.translate(lHand.x - 10, lHand.y + 42);
    const swing = Math.sin(globalTime * 3.5) * 0.14;
    ctx.rotate(swing);
    const glowRadius = 28 + 56 * glowLvl;
    const glow = ctx.createRadialGradient(0, 18, 4, 0, 18, glowRadius);
    glow.addColorStop(0, `rgba(255, 224, 120, ${(0.88 * glowLvl).toFixed(2)})`);
    glow.addColorStop(1, 'rgba(255, 190, 60, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 18, glowRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = outline;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(0, -34);
    ctx.lineTo(0, -10);
    ctx.stroke();
    ctx.fillStyle = glowLvl > 0.35 ? '#ffe17d' : '#787162';
    drawRoundedRect(ctx, -18, -10, 36, 48, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#3b2b1d';
    ctx.fillRect(-22, -16, 44, 10);
    ctx.fillRect(-22, 34, 44, 9);
    ctx.restore();
  } else if (scene.prop === 'coin') {
    ctx.save();
    const spin = Math.max(0.25, Math.abs(Math.cos(globalTime * 4.5)));
    ctx.translate(rHand.x + 12, rHand.y - 34 + Math.sin(globalTime * 5) * 5);
    ctx.scale(spin, 1);
    ctx.fillStyle = '#ffd43b';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.arc(0, 0, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#e09f1f';
    ctx.beginPath();
    ctx.arc(0, 0, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (scene.prop === 'book') {
    ctx.save();
    ctx.translate(0, -82);
    ctx.fillStyle = '#e9e1cf';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(0, -18);
    ctx.lineTo(-42, -26);
    ctx.lineTo(-42, 24);
    ctx.lineTo(0, 30);
    ctx.lineTo(42, 24);
    ctx.lineTo(42, -26);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -18);
    ctx.lineTo(0, 30);
    ctx.stroke();
    ctx.restore();
  } else if (scene.prop === 'broom') {
    ctx.save();
    ctx.translate(rHand.x + 4, rHand.y);
    ctx.rotate(0.25 + Math.sin(globalTime * 5) * 0.1);
    ctx.strokeStyle = outline;
    ctx.fillStyle = '#a36b39';
    ctx.lineWidth = 4;
    drawRoundedRect(ctx, -6, -90, 12, 165, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#e2c26b';
    ctx.beginPath();
    ctx.moveTo(-14, 72);
    ctx.lineTo(14, 72);
    ctx.lineTo(34, 134);
    ctx.lineTo(-34, 134);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  } else if (scene.prop === 'bag') {
    ctx.save();
    ctx.translate(-38, -110);
    ctx.fillStyle = '#b98b5b';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.ellipse(0, 0, 36, 46, -0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Arms
  drawArm(-60, -196, lElbow.x, lElbow.y, lHand.x, lHand.y);
  drawArm(60, -196, rElbow.x, rElbow.y, rHand.x, rHand.y);

  // Head
  const headY = -310 + Math.sin(globalTime * 3.1 + 0.5) * 3;
  const headTilt =
    scene.expression === 'tired'
      ? -0.09
      : isThinking
        ? 0.08
        : Math.sin(globalTime * 2.2) * 0.03;

  ctx.save();
  ctx.translate(0, headY);
  ctx.rotate(headTilt);

  // Ears
  ctx.fillStyle = style.skinTone;
  ctx.strokeStyle = outline;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.ellipse(-98, 8, 17, 22, -0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(98, 8, 17, 22, 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Head circle
  ctx.fillStyle = style.skinTone;
  ctx.beginPath();
  ctx.ellipse(0, 0, 96, 102, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Hair under hat
  ctx.fillStyle = '#2d201a';
  ctx.beginPath();
  ctx.arc(0, -16, 95, Math.PI * 1.05, Math.PI * 1.95);
  ctx.closePath();
  ctx.fill();

  // Rosy cheeks & freckles
  ctx.fillStyle = 'rgba(235, 110, 105, 0.44)';
  ctx.beginPath();
  ctx.ellipse(-56, 36, 17, 11, 0, 0, Math.PI * 2);
  ctx.ellipse(56, 36, 17, 11, 0, 0, Math.PI * 2);
  ctx.fill();
  if (style.hasFreckles) {
    ctx.fillStyle = '#5a311e';
    for (const [fx, fy] of [
      [-62, 34],
      [-51, 41],
      [-45, 32],
      [62, 34],
      [51, 41],
      [45, 32],
    ]) {
      ctx.beginPath();
      ctx.arc(fx, fy, 2.3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Blinking
  const blinkPhase = globalTime % 3.6;
  const isBlinking = blinkPhase > 3.46 || scene.expression === 'sleeping';

  const drawEye = (ex: number) => {
    ctx.save();
    ctx.translate(ex, 4);
    if (isBlinking) {
      ctx.strokeStyle = outline;
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 2, 16, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    } else if (scene.expression === 'happy') {
      ctx.strokeStyle = outline;
      ctx.lineWidth = 5.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 8, 17, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    } else {
      const eyeH =
        scene.expression === 'surprised'
          ? 24
          : scene.expression === 'tired'
            ? 17
            : 21;
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.ellipse(0, 0, 20, eyeH, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      const pupilY = scene.expression === 'tired' ? 5 : 1;
      ctx.fillStyle = '#1e1612';
      ctx.beginPath();
      ctx.arc(0, pupilY, scene.expression === 'surprised' ? 6.5 : 8.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(-3, pupilY - 3, 2.8, 0, Math.PI * 2);
      ctx.fill();

      if (scene.expression === 'tired' || scene.expression === 'sad') {
        ctx.fillStyle = style.skinTone;
        ctx.beginPath();
        ctx.ellipse(0, -10, 21, 13, 0, Math.PI, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = outline;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(-20, -2);
        ctx.quadraticCurveTo(0, 3, 20, -2);
        ctx.stroke();
      }
    }
    ctx.restore();
  };

  drawEye(-34);
  drawEye(34);

  if (style.hasGlasses) {
    ctx.strokeStyle = '#3a3430';
    ctx.lineWidth = 5;
    ctx.fillStyle = 'rgba(215, 240, 255, 0.16)';
    ctx.beginPath();
    ctx.arc(-34, 4, 27, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(34, 4, 27, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-7, 4);
    ctx.lineTo(7, 4);
    ctx.moveTo(-61, 4);
    ctx.lineTo(-93, -2);
    ctx.moveTo(61, 4);
    ctx.lineTo(93, -2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(-34, 4, 19, Math.PI * 1.15, Math.PI * 1.45);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(34, 4, 19, Math.PI * 1.15, Math.PI * 1.45);
    ctx.stroke();
  }

  // Eyebrows
  ctx.strokeStyle = outline;
  ctx.lineWidth = 5.5;
  ctx.lineCap = 'round';
  if (scene.expression === 'tired' || scene.expression === 'sad') {
    ctx.beginPath();
    ctx.moveTo(-54, -24);
    ctx.lineTo(-18, -32);
    ctx.moveTo(54, -24);
    ctx.lineTo(18, -32);
    ctx.stroke();
  } else if (scene.expression === 'determined') {
    ctx.beginPath();
    ctx.moveTo(-54, -34);
    ctx.lineTo(-18, -22);
    ctx.moveTo(54, -34);
    ctx.lineTo(18, -22);
    ctx.stroke();
  } else if (scene.expression === 'surprised') {
    ctx.beginPath();
    ctx.arc(-34, -28, 18, Math.PI * 1.2, Math.PI * 1.8);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(34, -28, 18, Math.PI * 1.2, Math.PI * 1.8);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(-50, -30);
    ctx.lineTo(-18, -32);
    ctx.moveTo(18, -32);
    ctx.lineTo(50, -30);
    ctx.stroke();
  }

  // Nose
  ctx.fillStyle = '#7e4e30';
  ctx.beginPath();
  ctx.ellipse(0, 26, 7, 5, 0, 0, Math.PI * 2);
  ctx.fill();

  // Animated lip-synced mouth
  const talkingOpen = Math.max(0, Math.min(1, audioLevel * 2.2));
  ctx.save();
  ctx.translate(0, 56);
  if (scene.expression === 'tired') {
    const mouthH = 18 + talkingOpen * 10;
    ctx.fillStyle = '#4e161b';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.ellipse(0, 2, 16, mouthH, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ea6a77';
    ctx.beginPath();
    ctx.ellipse(0, 12, 11, 10, 0, 0, Math.PI);
    ctx.fill();
  } else if (scene.expression === 'happy') {
    ctx.fillStyle = '#4e161b';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.arc(0, -6, 26, 0.1 * Math.PI, 0.9 * Math.PI);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ea6a77';
    ctx.beginPath();
    ctx.ellipse(0, 14, 14, 8, 0, 0, Math.PI);
    ctx.fill();
  } else if (scene.expression === 'surprised') {
    ctx.fillStyle = '#4e161b';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.ellipse(0, 2, 16, 21 + talkingOpen * 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (scene.expression === 'sad') {
    ctx.strokeStyle = outline;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 20, 20, Math.PI * 1.2, Math.PI * 1.8);
    ctx.stroke();
  } else {
    const h = 5 + talkingOpen * 16;
    ctx.fillStyle = '#4e161b';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 4;
    if (h > 8) {
      ctx.beginPath();
      ctx.ellipse(0, 0, 20, h, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ea6a77';
      ctx.beginPath();
      ctx.ellipse(0, h * 0.45, 11, h * 0.4, 0, 0, Math.PI);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(-18, 0);
      ctx.quadraticCurveTo(0, 9, 18, 0);
      ctx.stroke();
    }
  }
  ctx.restore();

  // Sweat drop
  if (scene.sweatDrops) {
    const dropShift = (globalTime * 28) % 24;
    ctx.fillStyle = '#73d7ff';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-72, -32 + dropShift);
    ctx.quadraticCurveTo(-84, -8 + dropShift, -72, -4 + dropShift);
    ctx.quadraticCurveTo(-60, -8 + dropShift, -72, -32 + dropShift);
    ctx.fill();
    ctx.stroke();
  }

  // Hat
  if (style.hat === 'straw') {
    ctx.save();
    ctx.translate(0, -68);
    ctx.rotate(0.06);
    ctx.fillStyle = '#d9b563';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.ellipse(0, 12, 136, 36, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(120, 82, 24, 0.32)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.ellipse(0, 12, 112, 26, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#e5c470';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.ellipse(0, -2, 74, 52, 0, Math.PI, Math.PI * 2);
    ctx.quadraticCurveTo(0, 20, -74, -2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#c83430';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-74, -2);
    ctx.quadraticCurveTo(0, 20, 74, -2);
    ctx.lineTo(72, -16);
    ctx.quadraticCurveTo(0, 4, -72, -16);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(120, 82, 24, 0.25)';
    ctx.lineWidth = 2;
    for (let x = -50; x <= 50; x += 20) {
      ctx.beginPath();
      ctx.moveTo(x, -46);
      ctx.lineTo(x * 0.7, -14);
      ctx.stroke();
    }
    ctx.restore();
  } else if (style.hat === 'cap') {
    ctx.save();
    ctx.translate(0, -56);
    ctx.fillStyle = '#2d68b8';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(0, 0, 88, Math.PI, Math.PI * 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(42, 4, 72, 18, 0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  if (isThinking) {
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(118, -86, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(140, -112, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore(); // head
  ctx.restore(); // root
}
