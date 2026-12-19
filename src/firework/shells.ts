import { COLOR_BY_ID, type ColorId, type StarKind, type StarSpec, type Stroke } from './types';
import type { ShowBurst } from './types';

const TAU = Math.PI * 2;

function companionColor(color: ColorId): ColorId {
  switch (color) {
    case 'red':
    case 'orange':
      return 'yellow';
    case 'yellow':
      return 'white';
    case 'green':
      return 'gold';
    case 'blue':
      return 'violet';
    case 'violet':
      return 'white';
    case 'white':
      return 'gold';
    case 'gold':
      return 'white';
    default:
      return 'gold';
  }
}

function coreColor(color: ColorId): ColorId {
  return color === 'white' ? 'gold' : 'white';
}

interface ShellStarOptions {
  angle: number;
  speed: number;
  kind: StarKind;
  color: ColorId;
  size: number;
  life: number;
  intensity: number;
  trail: number;
  gravity: number;
  delay?: number;
  seed?: number;
  x?: number;
  y?: number;
}

function shellStar(rng: () => number, options: ShellStarOptions): StarSpec {
  const speed = options.speed;
  return {
    x: options.x ?? 0,
    y: options.y ?? 0,
    vx: Math.cos(options.angle) * speed,
    vy: Math.sin(options.angle) * speed,
    kind: options.kind,
    color: options.color,
    rgb: COLOR_BY_ID[options.color].rgb,
    size: options.size,
    life: options.life,
    intensity: options.intensity,
    trail: options.trail,
    delay: options.delay ?? 0,
    seed: options.seed ?? rng(),
    hold: false,
    gravity: options.gravity,
  };
}

export interface ShellBurstPalette {
  primary: ColorId;
  secondary: ColorId;
  accent?: ColorId;
  willow?: ColorId;
}

/**
 * Classic layered spherical shell: bright core, colored inner balls, an evenly
 * spaced outer ring, crackling glitter and long hanging willow tails.
 */
export function buildSphericalShellBurst(
  palette: ShellBurstPalette,
  rng: () => number,
): ShowBurst {
  const accent = palette.accent ?? 'white';
  const willowColor = palette.willow ?? 'gold';
  const stars: StarSpec[] = [];
  const phase = rng() * TAU;

  for (let i = 0; i < 10; i += 1) {
    stars.push(shellStar(rng, {
      angle: phase + (i / 10) * TAU + (rng() - 0.5) * 0.08,
      speed: 0.85 + rng() * 0.65,
      kind: 'botan',
      color: i % 2 === 0 ? accent : palette.secondary,
      size: 0.064 + rng() * 0.012,
      life: 0.68 + rng() * 0.3,
      intensity: 3.3 + rng() * 0.9,
      trail: 0.032,
      gravity: 0.24,
    }));
  }

  for (let i = 0; i < 36; i += 1) {
    stars.push(shellStar(rng, {
      angle: phase + (i / 36) * TAU + (rng() - 0.5) * 0.09,
      speed: 2.0 + rng() * 0.72,
      kind: 'botan',
      color: i % 5 === 0 ? palette.secondary : palette.primary,
      size: 0.052 + rng() * 0.011,
      life: 1.02 + rng() * 0.38,
      intensity: 2.7 + rng() * 0.85,
      trail: 0.05 + rng() * 0.015,
      gravity: 0.16,
    }));
  }

  for (let i = 0; i < 44; i += 1) {
    stars.push(shellStar(rng, {
      angle: phase + (i / 44) * TAU + (rng() - 0.5) * 0.13,
      speed: 3.1 + rng() * 0.75,
      kind: 'kiku',
      color: i % 2 === 0 ? palette.secondary : palette.primary,
      size: 0.042 + rng() * 0.01,
      life: 1.25 + rng() * 0.48,
      intensity: 2.2 + rng() * 0.85,
      trail: 0.08 + rng() * 0.03,
      gravity: 0.2,
      delay: 0.03 + rng() * 0.04,
    }));
  }

  for (let i = 0; i < 56; i += 1) {
    const color = i % 5 === 0 ? accent : i % 3 === 0 ? palette.secondary : palette.primary;
    stars.push(shellStar(rng, {
      angle: phase + (i / 56) * TAU + (rng() - 0.5) * 0.025,
      speed: 4.22 + (rng() - 0.5) * 0.18,
      kind: i % 3 === 0 ? 'crackle' : 'botan',
      color,
      size: 0.035 + rng() * 0.009,
      life: 1.2 + rng() * 0.44,
      intensity: 2.5 + rng() * 0.85,
      trail: 0.05 + rng() * 0.018,
      gravity: 0.12,
      delay: 0.08,
      seed: i % 6 === 0 ? rng() * 0.045 : rng(),
    }));
  }

  for (let i = 0; i < 30; i += 1) {
    stars.push(shellStar(rng, {
      angle: rng() * TAU,
      speed: 4.6 + rng() * 1.15,
      kind: 'crackle',
      color: i % 2 === 0 ? accent : palette.secondary,
      size: 0.032 + rng() * 0.008,
      life: 0.92 + rng() * 0.46,
      intensity: 2.6 + rng() * 0.95,
      trail: 0.045 + rng() * 0.015,
      gravity: 0.16,
      delay: 0.12 + rng() * 0.05,
      seed: i % 4 === 0 ? rng() * 0.045 : rng(),
    }));
  }

  for (let i = 0; i < 40; i += 1) {
    const longTail = i % 3 !== 0;
    stars.push(shellStar(rng, {
      angle: phase + (i / 40) * TAU + (rng() - 0.5) * 0.16,
      speed: 3.8 + rng() * 1.25,
      kind: longTail ? 'willow' : 'kiku',
      color: i % 6 === 0 ? accent : i % 4 === 0 ? palette.secondary : willowColor,
      size: 0.038 + rng() * 0.008,
      life: 1.68 + rng() * 0.78,
      intensity: 1.9 + rng() * 0.85,
      trail: longTail ? 0.15 + rng() * 0.07 : 0.09 + rng() * 0.03,
      gravity: 0.42 + rng() * 0.28,
      delay: 0.14 + rng() * 0.12,
    }));
  }

  return { stars, colors: [palette.primary, palette.secondary, accent, willowColor], sourceCount: stars.length };
}

interface DotPoint {
  x: number;
  y: number;
  w: number;
}

function dotStroke(
  points: DotPoint[],
  color: ColorId,
  kind: StarKind,
  width: number,
): Stroke {
  return { points, color, kind, width, mode: 'dots' };
}

function lineStroke(points: DotPoint[], color: ColorId, kind: StarKind, width: number): Stroke {
  return { points, color, kind, width };
}

function ringPoints(cx: number, cy: number, radius: number, count: number, width: number, phase = 0): DotPoint[] {
  return Array.from({ length: count }, (_, i) => {
    const angle = phase + (i / count) * TAU;
    return { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius, w: width };
  });
}

/** 2D inspiration-card preview shared by the desktop and any future catalog UI. */
export function buildSphericalPreview(): Stroke[] {
  const strokes: Stroke[] = [];
  const addRing = (
    cx: number,
    cy: number,
    radius: number,
    count: number,
    colors: ColorId[],
    kind: StarKind,
    width: number,
    phase = 0,
  ) => {
    const grouped = new Map<ColorId, DotPoint[]>();
    ringPoints(cx, cy, radius, count, width, phase).forEach((point, index) => {
      const color = colors[index % colors.length];
      const list = grouped.get(color);
      if (list) list.push(point);
      else grouped.set(color, [point]);
    });
    for (const [color, points] of grouped) strokes.push(dotStroke(points, color, kind, width));
  };

  addRing(0, 0.22, 0.52, 30, ['red', 'gold', 'white'], 'botan', 0.028, 0.08);
  addRing(0, 0.22, 0.36, 22, ['red', 'white', 'gold'], 'kiku', 0.024, 0.2);
  addRing(0, 0.22, 0.17, 12, ['gold', 'white'], 'botan', 0.032);
  addRing(-0.7, -0.3, 0.26, 14, ['blue', 'violet', 'white'], 'botan', 0.026, 0.15);
  addRing(0.7, -0.3, 0.26, 14, ['pink', 'gold', 'white'], 'kiku', 0.026, 0.1);

  const tailAngles = [0.28, 0.5, 0.72, 0.9];
  for (const side of [-1, 1]) {
    tailAngles.forEach((offset, index) => {
      const startX = side * (0.28 + offset * 0.55);
      const startY = 0.02 - offset * 0.12;
      strokes.push(lineStroke(
        [
          { x: startX, y: startY, w: 0.02 },
          { x: startX + side * (0.08 + index * 0.015), y: startY - 0.34, w: 0.018 },
          { x: startX + side * (0.04 - index * 0.012), y: startY - 0.72, w: 0.014 },
        ],
        index % 3 === 0 ? 'yellow' : 'gold',
        'willow',
        0.018,
      ));
    });
  }

  return strokes;
}

export const SPHERE_SHOW_PREVIEW = buildSphericalPreview();
export { companionColor, coreColor };
