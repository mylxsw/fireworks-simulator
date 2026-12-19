import { COLOR_BY_ID, type ColorId, type StarKind, type StarSpec, type Stroke } from './types';
import type { ShowBurst } from './types';

const TAU = Math.PI * 2;
type Rng = () => number;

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

type Range = [number, number];

interface ShellLayer {
  count: number;
  speed: Range;
  colors: ColorId[] | ((index: number, angle: number) => ColorId);
  kind: StarKind;
  size: Range;
  life: Range;
  intensity: Range;
  trail: Range | number;
  gravity: Range | number;
  streak?: number;
  delay?: Range;
  /** Angular jitter as a fraction of the even spacing between spokes. */
  jitter?: number;
  randomAngle?: boolean;
  /** Evenly distributed over this arc instead of the full circle. */
  angleRange?: Range;
  phase?: number;
  /** Shapes the falloff from min speed to max speed. */
  speedPower?: number;
  x?: number;
  y?: number;
}

function rangeValue(rng: Rng, value: Range | number): number {
  return typeof value === 'number' ? value : value[0] + rng() * (value[1] - value[0]);
}

function addLayer(stars: StarSpec[], rng: Rng, layer: ShellLayer): void {
  const phase = layer.phase ?? rng() * TAU;
  const spacing = TAU / layer.count;
  for (let i = 0; i < layer.count; i += 1) {
    let angle: number;
    if (layer.randomAngle) {
      angle = rng() * TAU;
    } else if (layer.angleRange) {
      const [min, max] = layer.angleRange;
      const step = (max - min) / layer.count;
      angle = min + (i + 0.5) * step + (rng() - 0.5) * step * (layer.jitter ?? 0.4);
    } else {
      angle = phase + i * spacing + (rng() - 0.5) * spacing * (layer.jitter ?? 0.4);
    }
    const t = Math.pow(rng(), layer.speedPower ?? 1);
    const speed = layer.speed[0] + t * (layer.speed[1] - layer.speed[0]);
    const color = typeof layer.colors === 'function'
      ? layer.colors(i, angle)
      : layer.colors[Math.floor(rng() * layer.colors.length)];
    const delay = layer.delay ? rangeValue(rng, layer.delay) : 0;
    stars.push({
      x: layer.x ?? 0,
      y: layer.y ?? 0,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      kind: layer.kind,
      color,
      rgb: COLOR_BY_ID[color].rgb,
      size: rangeValue(rng, layer.size),
      life: rangeValue(rng, layer.life),
      intensity: rangeValue(rng, layer.intensity) * 0.62,
      trail: rangeValue(rng, layer.trail),
      delay,
      seed: rng(),
      hold: false,
      gravity: rangeValue(rng, layer.gravity),
      streak: layer.streak,
    });
  }
}

function uniqueColors(stars: StarSpec[]): ColorId[] {
  return [...new Set(stars.map((star) => star.color))];
}

/** A single soft pistil burst nested inside a larger shell. */
function addPistil(
  stars: StarSpec[],
  rng: Rng,
  x: number,
  y: number,
  colors: ColorId[],
  count = 14,
  delay: Range = [0.02, 0.1],
): void {
  addLayer(stars, rng, {
    x,
    y,
    count: Math.round(count * 1.25),
    speed: [0.4, 1.15],
    colors,
    kind: 'botan',
    size: [0.072, 0.104],
    life: [0.92, 1.38],
    intensity: [5.0, 6.6],
    trail: [0.04, 0.08],
    gravity: 0.18,
    streak: 9,
    delay,
    randomAngle: true,
  });
}

/**
 * Gold chrysanthemum sphere: a bright core, hundreds of fine radial spokes
 * and a crisp outer rim of long burning tips (reference 10.0s / 17.5s).
 */
export function buildGoldChrysanthemumBurst(rng: Rng): ShowBurst {
  const stars: StarSpec[] = [];

  addLayer(stars, rng, {
    count: 18,
    speed: [0.65, 1.5],
    colors: ['white', 'gold', 'yellow'],
    kind: 'botan',
    size: [0.08, 0.11],
    life: [0.88, 1.32],
    intensity: [4.6, 6.0],
    trail: [0.05, 0.09],
    gravity: 0.14,
    streak: 8,
    randomAngle: true,
  });

  addLayer(stars, rng, {
    count: 100,
    speed: [2.0, 5.1],
    speedPower: 0.85,
    colors: ['gold', 'gold', 'yellow', 'white'],
    kind: 'kiku',
    size: [0.044, 0.058],
    life: [1.18, 1.7],
    intensity: [3.0, 4.2],
    trail: [0.3, 0.4],
    gravity: 0.12,
    streak: 44,
    delay: [0, 0.05],
    jitter: 1.05,
  });

  addLayer(stars, rng, {
    count: 105,
    speed: [4.3, 6.1],
    speedPower: 0.9,
    colors: ['gold', 'gold', 'yellow', 'white'],
    kind: 'kiku',
    size: [0.048, 0.064],
    life: [1.28, 1.82],
    intensity: [3.4, 4.8],
    trail: [0.34, 0.45],
    gravity: 0.13,
    streak: 55,
    delay: [0.02, 0.08],
    jitter: 0.8,
  });

  addLayer(stars, rng, {
    count: 180,
    speed: [6.45, 7.0],
    colors: (i) => (i % 5 === 0 ? 'white' : i % 4 === 0 ? 'yellow' : 'gold'),
    kind: 'kiku',
    size: [0.056, 0.074],
    life: [1.4, 1.95],
    intensity: [4.0, 5.6],
    trail: [0.38, 0.5],
    gravity: 0.16,
    streak: 66,
    delay: [0.03, 0.09],
    jitter: 0.24,
  });

  addLayer(stars, rng, {
    count: 130,
    speed: [6.86, 7.02],
    colors: (i) => (i % 4 === 0 ? 'white' : i % 3 === 0 ? 'yellow' : 'gold'),
    kind: 'kiku',
    size: [0.062, 0.082],
    life: [1.35, 1.85],
    intensity: [4.6, 6.2],
    trail: [0.05, 0.1],
    gravity: 0.15,
    streak: 10,
    delay: [0.05, 0.12],
    jitter: 0.16,
  });

  addLayer(stars, rng, {
    count: 24,
    speed: [5.55, 6.5],
    colors: ['gold', 'yellow', 'white'],
    kind: 'willow',
    size: [0.05, 0.066],
    life: [1.9, 2.6],
    intensity: [3.2, 4.4],
    trail: [0.36, 0.48],
    gravity: [0.4, 0.6],
    streak: 46,
    delay: [0.08, 0.18],
    jitter: 0.8,
  });

  addPistil(stars, rng, -0.95, 0.65, ['white', 'yellow', 'gold'], 16);

  return { stars, colors: uniqueColors(stars), sourceCount: stars.length };
}

/**
 * A huge sphere of two-tone dots with fine connecting hairs, a few wisps
 * drifting outside the rim and a dense glowing orange ball at the centre
 * (reference 11.5s-13.5s).
 */
export function buildDottedPistilBurst(rng: Rng): ShowBurst {
  const stars: StarSpec[] = [];

  addLayer(stars, rng, {
    count: 210,
    speed: [6.6, 7.0],
    colors: (i, angle) => {
      const side = Math.cos(angle - 0.12);
      if (side > 0.2) return i % 5 === 0 ? 'white' : i % 3 === 0 ? 'yellow' : 'red';
      if (side < -0.2) return i % 5 === 0 ? 'white' : i % 3 === 0 ? 'green' : 'gold';
      return i % 2 === 0 ? 'white' : 'gold';
    },
    kind: 'kiku',
    size: [0.068, 0.09],
    life: [1.5, 2.1],
    intensity: [4.4, 6.0],
    trail: [0.05, 0.09],
    gravity: 0.24,
    streak: 8,
    delay: [0, 0.03],
    jitter: 0.16,
    phase: 0.12,
  });

  addLayer(stars, rng, {
    count: 185,
    speed: [6.55, 7.0],
    colors: (i, angle) => {
      const side = Math.cos(angle - 0.12);
      if (side > 0.2) return i % 4 === 0 ? 'orange' : i % 3 === 0 ? 'red' : 'yellow';
      return i % 5 === 0 ? 'white' : i % 3 === 0 ? 'blue' : 'green';
    },
    kind: 'kiku',
    size: [0.02, 0.028],
    life: [1.5, 2.0],
    intensity: [1.4, 2.0],
    trail: [0.46, 0.6],
    gravity: 0.36,
    streak: 72,
    delay: [0.02, 0.08],
    jitter: 0.7,
  });

  addLayer(stars, rng, {
    count: 64,
    speed: [7.7, 8.7],
    colors: ['blue', 'green', 'white', 'blue'],
    kind: 'kiku',
    size: [0.018, 0.026],
    life: [1.25, 1.85],
    intensity: [1.0, 1.5],
    trail: [0.54, 0.68],
    gravity: 0.52,
    streak: 84,
    delay: [0.05, 0.14],
    jitter: 0.5,
  });

  addLayer(stars, rng, {
    count: 46,
    speed: [3.3, 5.6],
    colors: ['white', 'gold', 'green', 'red'],
    kind: 'kiku',
    size: [0.03, 0.04],
    life: [1.15, 1.7],
    intensity: [2.2, 3.1],
    trail: [0.32, 0.44],
    gravity: 0.3,
    streak: 32,
    delay: [0.02, 0.08],
    jitter: 1.1,
  });

  addLayer(stars, rng, {
    count: 130,
    speed: [2.2, 3.15],
    colors: (i) => (i % 7 === 0 ? 'white' : i % 5 === 0 ? 'gold' : i % 3 === 0 ? 'yellow' : 'orange'),
    kind: 'kiku',
    size: [0.05, 0.067],
    life: [1.0, 1.45],
    intensity: [4.4, 6.0],
    trail: [0.16, 0.25],
    gravity: 0.24,
    streak: 18,
    delay: [0.1, 0.16],
    jitter: 0.35,
  });

  addLayer(stars, rng, {
    x: 0,
    y: 0.06,
    count: 16,
    speed: [0.45, 1.1],
    colors: ['white', 'gold', 'orange'],
    kind: 'botan',
    size: [0.074, 0.1],
    life: [0.88, 1.24],
    intensity: [4.8, 6.2],
    trail: [0.06, 0.1],
    gravity: 0.28,
    streak: 8,
    delay: [0.08, 0.14],
    randomAngle: true,
  });

  return { stars, colors: uniqueColors(stars), sourceCount: stars.length };
}

/**
 * Cluster shell: a glowing nest of overlapping pistils, fine pale hairline
 * spokes, thick curved golden streaks and long hanging tails (reference 17-20s).
 */
export function buildClusterShellBurst(rng: Rng): ShowBurst {
  const stars: StarSpec[] = [];

  addLayer(stars, rng, {
    count: 220,
    speed: [6.15, 7.05],
    colors: (i) => (i % 6 === 0 ? 'green' : i % 5 === 0 ? 'blue' : 'white'),
    kind: 'kiku',
    size: [0.03, 0.04],
    life: [1.58, 2.18],
    intensity: [2.4, 3.4],
    trail: [0.42, 0.55],
    gravity: 0.4,
    streak: 66,
    delay: [0, 0.06],
    jitter: 0.8,
  });

  addLayer(stars, rng, {
    count: 80,
    speed: [5.45, 6.95],
    colors: ['gold', 'gold', 'yellow', 'white'],
    kind: 'kiku',
    size: [0.056, 0.078],
    life: [1.15, 1.72],
    intensity: [4.2, 5.8],
    trail: [0.36, 0.48],
    gravity: 0.42,
    streak: 58,
    delay: [0.03, 0.14],
    jitter: 0.55,
  });

  const arcs: Range[] = [
    [-0.65, 0.05],
    [0.3, 1.0],
    [1.45, 2.15],
    [2.9, 3.6],
    [4.15, 4.85],
    [5.25, 5.95],
  ];
  for (const angleRange of arcs) {
    addLayer(stars, rng, {
      count: 13,
      speed: [5.7, 6.9],
      colors: ['gold', 'yellow', 'white', 'gold'],
      kind: 'willow',
      size: [0.054, 0.074],
      life: [1.35, 1.95],
      intensity: [4.4, 5.8],
      trail: [0.46, 0.58],
      gravity: [0.55, 0.8],
      streak: 62,
      delay: [0.05, 0.15],
      angleRange,
      jitter: 0.35,
    });
  }

  addLayer(stars, rng, {
    count: 40,
    speed: [5.2, 6.6],
    colors: ['gold', 'yellow', 'white'],
    kind: 'willow',
    size: [0.046, 0.064],
    life: [2.1, 2.95],
    intensity: [3.4, 4.7],
    trail: [0.48, 0.62],
    gravity: [0.75, 1.02],
    streak: 48,
    delay: [0.1, 0.22],
    angleRange: [Math.PI + 0.12, TAU - 0.1],
    jitter: 0.42,
  });

  addLayer(stars, rng, {
    count: 34,
    speed: [0.55, 1.5],
    colors: ['white', 'gold', 'yellow', 'green'],
    kind: 'botan',
    size: [0.06, 0.086],
    life: [0.92, 1.4],
    intensity: [4.8, 6.4],
    trail: [0.04, 0.08],
    gravity: 0.28,
    streak: 9,
    delay: [0.02, 0.12],
    randomAngle: true,
  });

  const pistils: { x: number; y: number; colors: ColorId[] }[] = [
    { x: 0.02, y: 0.06, colors: ['white', 'gold', 'yellow'] },
    { x: -0.38, y: 0.32, colors: ['white', 'green', 'gold'] },
    { x: 0.42, y: 0.2, colors: ['white', 'gold', 'yellow'] },
    { x: -0.24, y: -0.24, colors: ['white', 'gold', 'green'] },
    { x: 0.3, y: -0.26, colors: ['white', 'yellow', 'blue'] },
    { x: -0.32, y: -0.46, colors: ['gold', 'white', 'yellow'] },
    { x: 0.36, y: -0.5, colors: ['white', 'gold', 'green'] },
  ];
  for (const pistil of pistils) {
    addPistil(stars, rng, pistil.x, pistil.y, pistil.colors, 15, [0.02, 0.12]);
  }

  return { stars, colors: uniqueColors(stars), sourceCount: stars.length };
}

/**
 * Crimson sphere with a near-solid glowing inner ball and weeping golden
 * willow arcs (reference 23-24s).
 */
export function buildCrimsonWillowBurst(rng: Rng): ShowBurst {
  const stars: StarSpec[] = [];

  addLayer(stars, rng, {
    count: 150,
    speed: [1.4, 3.8],
    colors: (i) => (i % 11 === 0 ? 'white' : i % 7 === 0 ? 'gold' : i % 3 === 0 ? 'red' : 'orange'),
    kind: 'kiku',
    size: [0.046, 0.062],
    life: [1.12, 1.64],
    intensity: [4.2, 5.6],
    trail: [0.24, 0.34],
    gravity: 0.15,
    streak: 34,
    delay: [0.02, 0.08],
    randomAngle: true,
  });

  addLayer(stars, rng, {
    count: 96,
    speed: [0.5, 2.7],
    colors: (i) => (i % 9 === 0 ? 'white' : i % 4 === 0 ? 'gold' : i % 3 === 0 ? 'yellow' : 'orange'),
    kind: 'botan',
    size: [0.058, 0.08],
    life: [0.88, 1.38],
    intensity: [4.4, 5.8],
    trail: [0.14, 0.22],
    gravity: 0.14,
    streak: 16,
    delay: [0.02, 0.08],
    randomAngle: true,
  });

  addLayer(stars, rng, {
    count: 300,
    speed: [2.3, 5.3],
    colors: (i) => (i % 11 === 0 ? 'white' : i % 7 === 0 ? 'gold' : i % 4 === 0 ? 'orange' : 'red'),
    kind: 'kiku',
    size: [0.052, 0.07],
    life: [1.2, 1.78],
    intensity: [4.6, 6.2],
    trail: [0.28, 0.4],
    gravity: 0.14,
    streak: 42,
    delay: [0, 0.05],
    jitter: 0.42,
  });

  addLayer(stars, rng, {
    count: 175,
    speed: [6.9, 8.0],
    colors: (i) => (i % 7 === 0 ? 'white' : i % 5 === 0 ? 'orange' : i % 3 === 0 ? 'gold' : 'red'),
    kind: 'kiku',
    size: [0.036, 0.048],
    life: [1.35, 1.98],
    intensity: [3.0, 4.2],
    trail: [0.48, 0.62],
    gravity: 0.3,
    streak: 68,
    delay: [0.02, 0.08],
    jitter: 0.5,
  });

  addLayer(stars, rng, {
    count: 38,
    speed: [6.2, 7.4],
    colors: ['gold', 'gold', 'yellow', 'white'],
    kind: 'willow',
    size: [0.056, 0.074],
    life: [2.1, 2.8],
    intensity: [4.0, 5.4],
    trail: [0.52, 0.68],
    gravity: [0.62, 0.88],
    streak: 58,
    delay: [0.1, 0.22],
    angleRange: [Math.PI + 0.08, TAU - 0.06],
    jitter: 0.48,
  });

  const droopArcs: Range[] = [
    [0.0, 0.95],
    [Math.PI - 0.95, Math.PI + 0.02],
  ];
  for (const angleRange of droopArcs) {
    addLayer(stars, rng, {
      count: 24,
      speed: [6.2, 7.4],
      colors: ['gold', 'yellow', 'white', 'gold'],
      kind: 'willow',
      size: [0.056, 0.074],
      life: [2.3, 3.1],
      intensity: [4.2, 5.6],
      trail: [0.58, 0.76],
      gravity: [0.86, 1.12],
      streak: 60,
      delay: [0.08, 0.2],
      angleRange,
      jitter: 0.5,
    });
  }

  addLayer(stars, rng, {
    count: 16,
    speed: [6.0, 7.0],
    colors: ['gold', 'yellow', 'white'],
    kind: 'willow',
    size: [0.054, 0.07],
    life: [2.2, 2.9],
    intensity: [4.0, 5.2],
    trail: [0.56, 0.72],
    gravity: [0.92, 1.16],
    streak: 56,
    delay: [0.12, 0.24],
    angleRange: [1.15, 1.95],
    jitter: 0.5,
  });

  const pistils: { x: number; y: number; colors: ColorId[] }[] = [
    { x: 0, y: 0.06, colors: ['white', 'gold', 'orange'] },
    { x: -0.36, y: 0.34, colors: ['white', 'gold', 'orange'] },
    { x: 0.32, y: 0.14, colors: ['white', 'yellow', 'orange'] },
    { x: -0.06, y: -0.42, colors: ['white', 'gold', 'red'] },
  ];
  for (const pistil of pistils) {
    addPistil(stars, rng, pistil.x, pistil.y, pistil.colors, 12, [0.02, 0.1]);
  }

  return { stars, colors: uniqueColors(stars), sourceCount: stars.length };
}

/**
 * Grand mint/gold sphere: inner golden spokes, thick gold spikes, a
 * green-white dotted rim, pale blue hairlines and long drooping tails
 * (reference 26.5s / 30s).
 */
export function buildAuroraSphereBurst(rng: Rng): ShowBurst {
  const stars: StarSpec[] = [];

  addLayer(stars, rng, {
    count: 145,
    speed: [4.0, 5.6],
    colors: ['gold', 'gold', 'yellow', 'white'],
    kind: 'kiku',
    size: [0.054, 0.072],
    life: [1.38, 1.92],
    intensity: [4.0, 5.4],
    trail: [0.34, 0.48],
    gravity: 0.25,
    streak: 56,
    delay: [0, 0.06],
    jitter: 0.75,
  });

  addLayer(stars, rng, {
    count: 75,
    speed: [5.65, 6.82],
    colors: ['gold', 'gold', 'yellow', 'white'],
    kind: 'kiku',
    size: [0.048, 0.064],
    life: [1.55, 2.1],
    intensity: [4.0, 5.4],
    trail: [0.42, 0.55],
    gravity: 0.32,
    streak: 62,
    delay: [0.02, 0.1],
    jitter: 0.5,
  });

  addLayer(stars, rng, {
    count: 192,
    speed: [6.55, 7.05],
    colors: (i) => (i % 3 === 0 ? 'green' : i % 5 === 0 ? 'blue' : i % 2 === 0 ? 'white' : 'gold'),
    kind: 'kiku',
    size: [0.064, 0.084],
    life: [1.6, 2.28],
    intensity: [4.0, 5.6],
    trail: [0.05, 0.1],
    gravity: 0.22,
    streak: 8,
    delay: [0.03, 0.1],
    jitter: 0.18,
  });

  addLayer(stars, rng, {
    count: 155,
    speed: [5.0, 6.9],
    colors: (i) => (i % 4 === 0 ? 'green' : i % 3 === 0 ? 'blue' : 'white'),
    kind: 'kiku',
    size: [0.028, 0.038],
    life: [1.8, 2.45],
    intensity: [2.3, 3.2],
    trail: [0.44, 0.58],
    gravity: 0.42,
    streak: 68,
    delay: [0.02, 0.1],
    jitter: 0.8,
  });

  addLayer(stars, rng, {
    count: 30,
    speed: [5.6, 6.9],
    colors: ['gold', 'white', 'green', 'yellow'],
    kind: 'willow',
    size: [0.044, 0.06],
    life: [2.2, 3.0],
    intensity: [3.4, 4.6],
    trail: [0.44, 0.58],
    gravity: [0.8, 1.06],
    streak: 46,
    delay: [0.1, 0.2],
    angleRange: [Math.PI + 0.12, TAU - 0.1],
    jitter: 0.42,
  });

  addLayer(stars, rng, {
    count: 14,
    speed: [0.45, 1.1],
    colors: ['white', 'gold', 'yellow'],
    kind: 'botan',
    size: [0.074, 0.102],
    life: [0.9, 1.3],
    intensity: [4.8, 6.2],
    trail: [0.06, 0.1],
    gravity: 0.26,
    streak: 8,
    randomAngle: true,
  });

  return { stars, colors: uniqueColors(stars), sourceCount: stars.length };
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
  const cx = 0;
  const cy = 0.16;
  const addRing = (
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

  const spokes = 26;
  for (let i = 0; i < spokes; i += 1) {
    const angle = (i / spokes) * TAU + 0.08;
    const inner = 0.1;
    const outer = 0.56 + (i % 3) * 0.035;
    const color: ColorId = i % 5 === 0 ? 'white' : i % 3 === 0 ? 'yellow' : 'gold';
    strokes.push(lineStroke(
      [
        { x: cx + Math.cos(angle) * inner, y: cy + Math.sin(angle) * inner, w: 0.016 },
        { x: cx + Math.cos(angle) * outer, y: cy + Math.sin(angle) * outer, w: 0.02 },
      ],
      color,
      'kiku',
      0.014,
    ));
  }
  addRing(0.62, 34, ['gold', 'white', 'yellow', 'gold'], 'kiku', 0.022, 0.06);
  addRing(0.42, 22, ['gold', 'yellow', 'white'], 'kiku', 0.022, 0.14);
  addRing(0.24, 14, ['orange', 'white', 'gold'], 'botan', 0.03);

  const tails: { x: number; y: number; len: number; side: number }[] = [
    { x: -0.34, y: 0.02, len: 0.52, side: -1 },
    { x: -0.16, y: -0.05, len: 0.68, side: -1 },
    { x: 0.08, y: -0.08, len: 0.62, side: 1 },
    { x: 0.3, y: 0.0, len: 0.5, side: 1 },
  ];
  for (const tail of tails) {
    strokes.push(lineStroke(
      [
        { x: cx + tail.x, y: cy + tail.y, w: 0.016 },
        { x: cx + tail.x + tail.side * 0.08, y: cy + tail.y - tail.len * 0.55, w: 0.014 },
        { x: cx + tail.x + tail.side * 0.04, y: cy + tail.y - tail.len, w: 0.012 },
      ],
      'yellow',
      'willow',
      0.014,
    ));
  }

  return strokes;
}

export const SPHERE_SHOW_PREVIEW = buildSphericalPreview();
export { companionColor, coreColor };
