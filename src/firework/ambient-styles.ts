import catalog from '../../shared/firework-catalog.json';
import { buildLiveCrown } from './compiler';
import { companionColor, coreColor } from './shells';
import { COLOR_BY_ID, type ColorId, type StarKind, type StarSpec } from './types';

const TAU = Math.PI * 2;
const CLASSIC_KINDS: StarKind[] = ['willow', 'kiku', 'botan', 'crackle'];

export interface AmbientStyleContext {
  x: number;
  y: number;
  color: ColorId;
  rng: () => number;
  scale: number;
}

export type AmbientStyleBuilder = (ctx: AmbientStyleContext) => StarSpec[];

export interface AmbientStyle {
  id: string;
  name: string;
  hint: string;
  build: AmbientStyleBuilder;
}

export interface AmbientStyleOption {
  id: string;
  name: string;
  hint: string;
}

interface AmbientStarOptions {
  angle: number;
  speed: number;
  kind: StarKind;
  color: ColorId;
  size: number;
  life: number;
  intensity: number;
  trail: number;
  gravity?: number;
  delay?: number;
  seed?: number;
  x?: number;
  y?: number;
}

function ambientStar(ctx: AmbientStyleContext, options: AmbientStarOptions): StarSpec {
  const angle = options.angle;
  const speed = options.speed;
  return {
    x: options.x ?? ctx.x,
    y: options.y ?? ctx.y,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    kind: options.kind,
    color: options.color,
    rgb: COLOR_BY_ID[options.color].rgb,
    size: options.size * (0.66 + 0.34 * ctx.scale),
    life: options.life * (0.82 + 0.18 * ctx.scale),
    intensity: options.intensity * (0.72 + 0.28 * ctx.scale),
    trail: options.trail,
    delay: options.delay ?? 0,
    seed: options.seed ?? ctx.rng(),
    hold: false,
    gravity: options.gravity ?? 0.14,
  };
}

function buildClassic({ color, x, y, rng, scale }: AmbientStyleContext): StarSpec[] {
  const kind = CLASSIC_KINDS[Math.floor(rng() * CLASSIC_KINDS.length)];
  return buildLiveCrown(color, x, y, rng, scale, kind);
}

function buildPeony({ color, x, y, rng, scale }: AmbientStyleContext): StarSpec[] {
  const ctx = { color, x, y, rng, scale };
  const stars: StarSpec[] = [];
  const companion = companionColor(color);
  const core = coreColor(color);

  for (let i = 0; i < 10; i += 1) {
    stars.push(ambientStar(ctx, {
      angle: rng() * TAU,
      speed: (1.05 + rng() * 1.05) * scale,
      kind: 'botan',
      color: i % 2 === 0 ? core : 'gold',
      size: 0.05 + rng() * 0.01,
      life: 0.78 + rng() * 0.25,
      intensity: 3.1 + rng() * 0.7,
      trail: 0.04,
      gravity: 0.12,
    }));
  }
  for (let i = 0; i < 38; i += 1) {
    const accent = i % 5 === 0;
    stars.push(ambientStar(ctx, {
      angle: rng() * TAU,
      speed: (4.05 + Math.pow(rng(), 0.8) * 1.35) * scale,
      kind: 'botan',
      color: accent ? core : color,
      size: accent ? 0.043 : 0.05 + rng() * 0.008,
      life: 1.02 + rng() * 0.36,
      intensity: accent ? 2.5 : 2.9 + rng() * 0.6,
      trail: 0.052,
      gravity: 0.13,
    }));
  }
  for (let i = 0; i < 26; i += 1) {
    const petalColor = i % 4 === 0 ? 'gold' : i % 3 === 0 ? companion : color;
    stars.push(ambientStar(ctx, {
      angle: (i / 26) * TAU + (rng() - 0.5) * 0.14,
      speed: (5.25 + rng() * 0.55) * scale,
      kind: 'kiku',
      color: petalColor,
      size: 0.04 + rng() * 0.008,
      life: 0.96 + rng() * 0.34,
      intensity: 2.2 + rng() * 0.65,
      trail: 0.075,
      gravity: 0.13,
      delay: rng() * 0.04,
    }));
  }
  return stars;
}

function buildRing({ color, x, y, rng, scale }: AmbientStyleContext): StarSpec[] {
  const ctx = { color, x, y, rng, scale };
  const stars: StarSpec[] = [];
  const companion = companionColor(color);
  const core = coreColor(color);
  const phase = rng() * TAU;

  for (let i = 0; i < 42; i += 1) {
    const ringColor = i % 5 === 0 ? 'white' : i % 3 === 0 ? 'gold' : color;
    stars.push(ambientStar(ctx, {
      angle: phase + (i / 42) * TAU + (rng() - 0.5) * 0.035,
      speed: (5.05 + (rng() - 0.5) * 0.22) * scale,
      kind: i % 3 === 0 ? 'crackle' : 'botan',
      color: ringColor,
      size: 0.042 + rng() * 0.008,
      life: 1.08 + rng() * 0.34,
      intensity: 2.6 + rng() * 0.65,
      trail: 0.06,
      gravity: 0.12,
      seed: i % 6 === 0 ? rng() * 0.045 : rng(),
    }));
  }
  for (let i = 0; i < 26; i += 1) {
    stars.push(ambientStar(ctx, {
      angle: phase + 0.11 + (i / 26) * TAU + (rng() - 0.5) * 0.05,
      speed: (3.12 + (rng() - 0.5) * 0.16) * scale,
      kind: i % 4 === 0 ? 'crackle' : 'botan',
      color: i % 4 === 0 ? 'gold' : i % 2 === 0 ? companion : core,
      size: 0.038 + rng() * 0.008,
      life: 0.95 + rng() * 0.3,
      intensity: 2.45 + rng() * 0.6,
      trail: 0.05,
      gravity: 0.11,
      delay: 0.03,
    }));
  }
  for (let i = 0; i < 9; i += 1) {
    stars.push(ambientStar(ctx, {
      angle: (i / 9) * TAU + phase * 0.5,
      speed: (0.85 + rng() * 0.7) * scale,
      kind: 'botan',
      color: i % 2 === 0 ? core : 'gold',
      size: 0.05 + rng() * 0.008,
      life: 0.78 + rng() * 0.25,
      intensity: 3.2 + rng() * 0.7,
      trail: 0.04,
      gravity: 0.1,
    }));
  }
  return stars;
}

function buildWillow({ color, x, y, rng, scale }: AmbientStyleContext): StarSpec[] {
  const ctx = { color, x, y, rng, scale };
  const stars: StarSpec[] = [];

  for (let i = 0; i < 46; i += 1) {
    const longTail = i % 4 !== 0;
    const starColor = i % 5 === 0 ? color : i % 3 === 0 ? 'yellow' : 'gold';
    stars.push(ambientStar(ctx, {
      angle: rng() * TAU,
      speed: (4.05 + rng() * 1.65) * scale,
      kind: longTail ? 'willow' : 'kiku',
      color: starColor,
      size: 0.036 + rng() * 0.01,
      life: 1.42 + rng() * 0.78,
      intensity: 1.75 + rng() * 0.85,
      trail: longTail ? 0.16 + rng() * 0.06 : 0.09 + rng() * 0.035,
      gravity: 0.38 + rng() * 0.26,
      delay: rng() * 0.12,
    }));
  }
  for (let i = 0; i < 12; i += 1) {
    stars.push(ambientStar(ctx, {
      angle: rng() * TAU,
      speed: (4.7 + rng() * 1.1) * scale,
      kind: 'crackle',
      color: i % 2 === 0 ? 'white' : 'gold',
      size: 0.032 + rng() * 0.008,
      life: 0.78 + rng() * 0.32,
      intensity: 2.5 + rng() * 0.7,
      trail: 0.05,
      gravity: 0.18,
      delay: 0.08 + rng() * 0.08,
      seed: i % 3 === 0 ? rng() * 0.045 : rng(),
    }));
  }
  return stars;
}

function buildCrackle({ color, x, y, rng, scale }: AmbientStyleContext): StarSpec[] {
  const ctx = { color, x, y, rng, scale };
  const stars: StarSpec[] = [];
  const core = coreColor(color);

  for (let i = 0; i < 36; i += 1) {
    stars.push(ambientStar(ctx, {
      angle: rng() * TAU,
      speed: (3.85 + rng() * 1.85) * scale,
      kind: 'crackle',
      color: i % 4 === 0 ? core : color,
      size: 0.038 + rng() * 0.009,
      life: 0.76 + rng() * 0.42,
      intensity: 2.6 + rng() * 0.8,
      trail: 0.05,
      gravity: 0.15,
      seed: i % 3 === 0 ? rng() * 0.045 : rng(),
    }));
  }
  for (let i = 0; i < 20; i += 1) {
    stars.push(ambientStar(ctx, {
      angle: (i / 20) * TAU + (rng() - 0.5) * 0.18,
      speed: (5.25 + rng() * 0.95) * scale,
      kind: 'crackle',
      color: i % 2 === 0 ? 'gold' : 'yellow',
      size: 0.036 + rng() * 0.008,
      life: 0.88 + rng() * 0.34,
      intensity: 2.7 + rng() * 0.8,
      trail: 0.048,
      gravity: 0.16,
      delay: 0.04,
      seed: i % 2 === 0 ? rng() * 0.045 : rng(),
    }));
  }
  for (let i = 0; i < 10; i += 1) {
    stars.push(ambientStar(ctx, {
      angle: rng() * TAU,
      speed: (1.0 + rng() * 0.8) * scale,
      kind: 'botan',
      color: i % 2 === 0 ? 'white' : 'gold',
      size: 0.05 + rng() * 0.009,
      life: 0.72 + rng() * 0.25,
      intensity: 3.1 + rng() * 0.7,
      trail: 0.038,
      gravity: 0.12,
    }));
  }
  return stars;
}

function buildTriple({ color, x, y, rng, scale }: AmbientStyleContext): StarSpec[] {
  const ctx = { color, x, y, rng, scale };
  const stars: StarSpec[] = [];
  const companion = companionColor(color);
  const core = coreColor(color);
  const reach = 0.5 + scale * 0.55;
  const centers: { dx: number; dy: number; color: ColorId; delay: number; core: ColorId }[] = [
    { dx: -0.68 * reach, dy: 0.2 * reach, color, delay: 0, core },
    { dx: 0.68 * reach, dy: 0.16 * reach, color: companion, delay: 0.06, core: 'gold' },
    { dx: 0, dy: -0.5 * reach, color: 'gold', delay: 0.12, core: 'white' },
  ];

  for (const [index, center] of centers.entries()) {
    const cx = x + center.dx;
    const cy = y + center.dy;
    const phase = rng() * TAU;
    for (let i = 0; i < 16; i += 1) {
      const accent = i % 4 === 0;
      stars.push(ambientStar(ctx, {
        x: cx,
        y: cy,
        angle: phase + (i / 16) * TAU + (rng() - 0.5) * 0.12,
        speed: (2.65 + rng() * 0.95) * scale,
        kind: i % 3 === 0 ? 'kiku' : 'botan',
        color: accent ? center.core : i % 3 === 0 ? 'gold' : center.color,
        size: accent ? 0.04 : 0.045 + rng() * 0.008,
        life: 0.96 + rng() * 0.38,
        intensity: 2.4 + rng() * 0.75,
        trail: accent ? 0.07 : 0.052,
        gravity: 0.13,
        delay: center.delay + rng() * 0.035,
      }));
    }
    for (let i = 0; i < 5; i += 1) {
      stars.push(ambientStar(ctx, {
        x: cx,
        y: cy,
        angle: (i / 5) * TAU + phase,
        speed: (0.75 + rng() * 0.6) * scale,
        kind: 'botan',
        color: i % 2 === 0 ? center.core : 'gold',
        size: 0.048 + rng() * 0.01,
        life: 0.7 + rng() * 0.24,
        intensity: 3.1 + rng() * 0.7,
        trail: 0.038,
        gravity: 0.12,
        delay: center.delay,
      }));
    }
    if (index === 2) {
      // A few crown sparks tie the three centres together.
      for (let i = 0; i < 8; i += 1) {
        stars.push(ambientStar(ctx, {
          angle: rng() * TAU,
          speed: (4.5 + rng() * 0.9) * scale,
          kind: 'crackle',
          color: i % 2 === 0 ? 'gold' : 'white',
          size: 0.033 + rng() * 0.007,
          life: 0.78 + rng() * 0.3,
          intensity: 2.4 + rng() * 0.65,
          trail: 0.048,
          gravity: 0.16,
          delay: 0.05,
        }));
      }
    }
  }
  return stars;
}

function buildPalm({ color, x, y, rng, scale }: AmbientStyleContext): StarSpec[] {
  const ctx = { color, x, y, rng, scale };
  const stars: StarSpec[] = [];
  const fronds = 7;

  for (let frond = 0; frond < fronds; frond += 1) {
    const baseAngle = 0.46 + (frond / (fronds - 1)) * (Math.PI - 0.92);
    for (let i = 0; i < 6; i += 1) {
      const spread = (i - 2.5) * 0.06 + (rng() - 0.5) * 0.05;
      const angle = baseAngle + spread;
      const speedBoost = (rng() - 0.5) * 0.5;
      const starColor = frond % 3 === 0 ? color : i % 3 === 0 ? 'yellow' : 'gold';
      stars.push(ambientStar(ctx, {
        angle,
        speed: (4.35 + rng() * 1.3 + speedBoost) * scale,
        kind: i % 2 === 0 ? 'willow' : 'kiku',
        color: starColor,
        size: 0.036 + rng() * 0.009,
        life: 1.35 + rng() * 0.62,
        intensity: 1.85 + rng() * 0.8,
        trail: i % 2 === 0 ? 0.15 + rng() * 0.055 : 0.095 + rng() * 0.035,
        gravity: 0.48 + rng() * 0.24,
        delay: 0.02 + rng() * 0.07,
      }));
    }
  }
  for (let i = 0; i < 10; i += 1) {
    stars.push(ambientStar(ctx, {
      angle: rng() * TAU,
      speed: (2.0 + rng() * 1.3) * scale,
      kind: i % 4 === 0 ? 'crackle' : 'botan',
      color: i % 2 === 0 ? 'white' : color,
      size: 0.04 + rng() * 0.008,
      life: 0.82 + rng() * 0.35,
      intensity: 2.6 + rng() * 0.75,
      trail: 0.052,
      gravity: 0.16,
      delay: rng() * 0.05,
      seed: i % 3 === 0 ? rng() * 0.045 : rng(),
    }));
  }
  return stars;
}

// Pattern shells use a shallow plane so random depth projection cannot fill their gaps.
function ray(ctx: AmbientStyleContext, angle: number, speed: number, color: ColorId,
  delay = 0, life = 1.26, gravity = 0.16): StarSpec {
  const star = ambientStar(ctx, {
    angle: angle + (ctx.rng() - 0.5) * 0.022, speed: speed * ctx.scale,
    kind: 'kiku', color, size: 0.054 + ctx.rng() * 0.012, life: life + ctx.rng() * 0.12,
    intensity: 2.85 + ctx.rng() * 0.55, trail: 0.075, gravity, delay,
  });
  star.flat = true;
  return star;
}

function buildSpiral(ctx: AmbientStyleContext): StarSpec[] {
  const phase = ctx.rng() * TAU;
  const spin = ctx.rng() < 0.5 ? -1 : 1;
  return Array.from({ length: 60 }, (_, i) => {
    const t = (i % 20) / 19;
    const angle = phase + Math.floor(i / 20) * TAU / 3 + spin * t * 1.92;
    return ray(ctx, angle, 1.2 + t * 4.8, t < 0.22 ? 'white' : t < 0.6 ? 'pink' : ctx.color, (1 - t) * 0.23);
  });
}

function buildFan(ctx: AmbientStyleContext): StarSpec[] {
  const reverse = ctx.rng() < 0.5;
  return Array.from({ length: 55 }, (_, i) => {
    const blade = Math.floor(i / 5);
    const t = blade / 10;
    const angle = 0.24 + t * (Math.PI - 0.48);
    const color = blade % 2 ? 'pink' : ctx.color;
    return ray(ctx, angle, 3.4 + (i % 5) * 0.65, i % 5 === 4 ? 'white' : color,
      (reverse ? 1 - t : t) * 0.32, 1.5, 0.52);
  });
}

function buildOrbit(ctx: AmbientStyleContext): StarSpec[] {
  const tilt = (ctx.rng() - 0.5) * 1.25;
  return Array.from({ length: 68 }, (_, i) => {
    const a = i * TAU / 44;
    if (i >= 44) return ambientStar(ctx, {
      angle: ctx.rng() * TAU, speed: (1.7 + ctx.rng() * 0.9) * ctx.scale, kind: 'botan',
      color: ctx.color, size: 0.065, life: 1.32, intensity: 3, trail: 0.04,
    });
    const x = 6 * Math.cos(a), y = 1.8 * Math.sin(a);
    return ray(ctx, tilt + Math.atan2(y, x), Math.hypot(x, y), i % 4 ? 'pink' : 'white', 0.09);
  });
}

function buildButterfly(ctx: AmbientStyleContext): StarSpec[] {
  const tilt = (ctx.rng() - 0.5) * 0.65;
  return Array.from({ length: 64 }, (_, i) => {
    const a = i * TAU / 64;
    const r = 1.1 + Math.abs(Math.sin(2 * a)) * (Math.sin(a) > 0 ? 4.7 : 3.1);
    return ray(ctx, a + tilt, r, Math.sin(a) > 0 ? ctx.color : 'pink', 0.07 * Math.abs(Math.cos(a)));
  });
}

function buildSnow(ctx: AmbientStyleContext): StarSpec[] {
  const phase = ctx.rng() * TAU;
  return Array.from({ length: 66 }, (_, i) => {
    const axis = phase + Math.floor(i / 11) * TAU / 6;
    const j = i % 11;
    if (j < 7) return ray(ctx, axis, 0.95 + j * 0.75, j === 6 ? 'white' : ctx.color);
    const branch = j % 2 ? -1 : 1;
    return ray(ctx, axis + branch * (j < 9 ? 0.15 : 0.27), j < 9 ? 3.85 : 4.5, 'white', 0.09);
  });
}

function buildCrossette(ctx: AmbientStyleContext): StarSpec[] {
  const phase = ctx.rng() * TAU;
  const stars: StarSpec[] = [];
  for (let i = 0; i < 8; i++) {
    const angle = phase + i * TAU / 8;
    stars.push(ray(ctx, angle, 4.9, 'white', 0, 0.43));
    // At the split time the parent has travelled roughly 1.3 scaled world units.
    const radius = 1.3 * ctx.scale;
    const delay = 0.36 + ctx.rng() * 0.06;
    for (let j = 0; j < 8; j++) {
      const spark = ray(ctx, angle + j * TAU / 4, j < 4 ? 1.75 : 0.95,
        i % 2 ? ctx.color : 'pink', delay, 0.9, 0.29);
      spark.x += Math.cos(angle) * radius;
      spark.y += Math.sin(angle) * radius - 0.07;
      stars.push(spark);
    }
  }
  return stars;
}

// Draw in velocity space so all three silhouettes expand from one burst.
function buildTree(ctx: AmbientStyleContext, style: 'classic' | 'ribbon' | 'frost'): StarSpec[] {
  const stars: StarSpec[] = [];
  const frost = style === 'frost';
  const light = frost ? 'white' : 'yellow';
  function spark(x: number, y: number, color: ColorId, delay = 0, size = 1) {
    const star = ray(ctx, Math.atan2(y, x), Math.hypot(x, y) * 0.82, color, delay, 1.52, 0.085);
    star.size *= size * 1.16;
    star.trail = 0.035;
    stars.push(star);
  }

  if (style === 'ribbon') {
    const spin = ctx.rng() < 0.5 ? 1 : -1;
    for (let i = 0; i < 60; i++) {
      const t = (i / 59) ** 0.72;
      const angle = t * TAU * 3 + Math.PI / 2;
      const bulb = i % 5 === 0;
      spark(spin * 4.4 * t * Math.cos(angle), 4.7 - 9.4 * t + 0.58 * t * Math.sin(angle),
        bulb ? 'pink' : 'gold', (1 - t) * 0.24, bulb ? 1.65 : 1);
    }
  } else if (frost) {
    for (let i = 0; i < 13; i++) spark(0, 4.6 - i * 0.7, 'white');
    for (let row = 0; row < 4; row++) {
      for (const side of [-1, 1]) {
        const y = 4.4 - row * 2;
        const width = 1.65 + row * 0.9;
        for (let j = 1; j <= 6; j++) {
          const t = j / 6;
          spark(side * width * t, y - 2.6 * t, j === 6 ? 'white' : 'blue', row * 0.04, j === 6 ? 1.55 : 1);
        }
        spark(side * width * 0.72, y - 0.9, 'white', row * 0.04);
      }
    }
  } else {
    for (let row = 0; row < 3; row++) {
      const y = 4.95 - row * 2.7;
      const width = 2.15 + row * 1.13;
      for (const side of [-1, 1]) {
        const start = row ? width - 2.35 : 0;
        for (let j = 0; j < 7; j++) {
          const t = j / 7;
          spark(side * (start + (width - start) * t), y - 3.45 * t, 'green');
        }
        for (let j = 0; j <= row + 2; j++) {
          const t = j / (row + 3);
          spark(side * width * (1 - t), y - 3.45 - 0.36 * t,
            j % 2 ? 'red' : 'gold', 0.06 + row * 0.045, 1.32);
        }
      }
    }
  }
  for (let i = 0; i < 3; i++) spark(0, -4.5 - i * 0.65, light);
  for (let i = 0; i < 5; i++) {
    const angle = Math.PI / 2 + i * TAU / 5;
    spark(Math.cos(angle) * 0.8, 6.2 + Math.sin(angle) * 0.8, light, 0.17, 1.3);
  }
  spark(0, 6.2, 'white', 0.17, 2.6);
  return stars;
}

const BUILDERS: Record<string, AmbientStyleBuilder> = {
  crown: buildClassic,
  peony: buildPeony,
  ring: buildRing,
  willow: buildWillow,
  crackle: buildCrackle,
  triple: buildTriple,
  palm: buildPalm,
  spiral: buildSpiral,
  fan: buildFan,
  orbit: buildOrbit,
  butterfly: buildButterfly,
  snow: buildSnow,
  'tree-classic': ctx => buildTree(ctx, 'classic'),
  'tree-ribbon': ctx => buildTree(ctx, 'ribbon'),
  'tree-frost': ctx => buildTree(ctx, 'frost'),
  crossette: buildCrossette,
};

export const AMBIENT_STYLE_CATALOG: AmbientStyleOption[] = catalog.ambient.map(({ id, name, hint }) => ({
  id,
  name,
  hint,
}));

export const AMBIENT_STYLES: AmbientStyle[] = AMBIENT_STYLE_CATALOG
  .filter((entry) => {
    if (BUILDERS[entry.id]) return true;
    console.warn(`[firework] ambient style "${entry.id}" has no builder`);
    return false;
  })
  .map((entry) => ({ ...entry, build: BUILDERS[entry.id] }));

export const AMBIENT_STYLE_IDS: string[] = AMBIENT_STYLES.map((style) => style.id);
export const AMBIENT_STYLE_BY_ID = new Map(AMBIENT_STYLES.map((style) => [style.id, style]));

export function buildAmbientStyle(id: string, ctx: AmbientStyleContext): StarSpec[] {
  const style = AMBIENT_STYLE_BY_ID.get(id) ?? AMBIENT_STYLES[0];
  if (!style) return buildLiveCrown(ctx.color, ctx.x, ctx.y, ctx.rng, ctx.scale);
  return style.build(ctx);
}
