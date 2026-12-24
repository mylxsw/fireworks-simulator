import { buildPhoenixPaths } from '../presets';
import { shellPosition } from './shells';
import { COLOR_BY_ID, GRAVITY, SPHERE_DRAG, type ColorId, type ShowBurst, type StarSpec } from './types';

type Point = { x: number; y: number; z?: number };
type Random = () => number;

// Inner fans stay warm; the higher feathers carry the pink, violet and blue.
const WING_COLORS: ColorId[][] = [
  ['gold', 'red', 'orange', 'gold', 'pink', 'red', 'orange'],
  ['gold', 'orange', 'red', 'pink', 'orange', 'pink', 'gold'],
  ['gold', 'red', 'orange', 'pink', 'violet', 'red', 'gold'],
  ['orange', 'gold', 'pink', 'violet', 'blue', 'pink', 'orange'],
  ['gold', 'orange', 'pink', 'violet', 'blue', 'pink', 'yellow'],
];
const TAIL_COLORS: ColorId[] = ['red', 'pink', 'violet', 'blue', 'green', 'gold', 'yellow', 'gold', 'green', 'blue', 'violet', 'pink'];
const PHOENIX_RGB: Partial<Record<ColorId, StarSpec['rgb']>> = {
  red: [1, 0.025, 0.015],
  orange: [1, 0.24, 0.025],
  pink: [1, 0.025, 0.38],
  violet: [0.48, 0.055, 1],
  blue: [0.035, 0.30, 1],
  green: [0.025, 0.90, 0.48],
};

/** Release a comet toward a feather tip, then let it keep flying and falling. */
function comet(
  from: Point, to: Point, delay: number, flight: number, gravity: number, color: ColorId, rng: Random,
): StarSpec {
  const travel = -Math.expm1(-SPHERE_DRAG * flight) / SPHERE_DRAG;
  const fall = -GRAVITY * gravity / SPHERE_DRAG;
  const tint = PHOENIX_RGB[color];
  return {
    ...from,
    vx: (to.x - from.x) / travel,
    vy: (to.y - from.y - fall * (flight - travel)) / travel,
    vz: (rng() - 0.5) * 0.62,
    color, rgb: tint ?? COLOR_BY_ID[color].rgb,
    // Coloured comets keep the same hue in the head and shed embers.
    kind: tint ? 'botan' : 'willow', size: 0.045 + rng() * 0.034,
    delay, life: flight + 0.24 + rng() * 0.30,
    intensity: (9 + rng() * 7) * (tint ? 0.72 : 1), trail: 0.34 + rng() * 0.22, streak: 45,
    gravity, seed: rng(), hold: false,
  };
}

/** Cooling embers peel off the comet at positions it actually passes through. */
function shed(stars: StarSpec[], carrier: StarSpec, burn: number, count: number, rng: Random): void {
  for (let i = 0; i < count; i++) {
    const age = burn * (i + 0.7 * rng()) / count;
    const point = shellPosition(carrier, age);
    const drag = Math.exp(-SPHERE_DRAG * age);
    const fall = -GRAVITY * (carrier.gravity ?? 1) / SPHERE_DRAG;
    const drift = 0.05 + rng() * 0.1;
    const bright = rng() < 0.18;
    const shortBurn = bright && i % 2 === 0;
    const color = carrier.color === 'white' && !bright ? 'gold' : carrier.color;
    stars.push({
      x: point.x + (rng() - 0.5) * 0.10,
      y: point.y + (rng() - 0.5) * 0.12,
      z: point.z + (rng() - 0.5) * 0.24,
      vx: carrier.vx * drag * drift + (rng() - 0.5) * 0.25,
      vy: (fall + (carrier.vy - fall) * drag) * drift + (rng() - 0.63) * 0.23,
      vz: (rng() - 0.5) * 0.34,
      color, rgb: PHOENIX_RGB[color] ?? COLOR_BY_ID[color].rgb,
      kind: 'botan', size: bright ? 0.042 + rng() * 0.024 : 0.017 + rng() * 0.024,
      delay: carrier.delay + age,
      // Let the whole silhouette burn together once the last tail comets arrive.
      life: shortBurn ? 1.38 + rng() * 1.12 : 6.10 + rng() * 1.08 - (carrier.delay + age),
      intensity: bright ? 8 + rng() * 6 : 4 + rng() * 5,
      trail: 0.17 + rng() * 0.22, streak: 20,
      gravity: shortBurn ? 0.075 + rng() * 0.085 : 0.022 + rng() * 0.031,
      seed: rng(), hold: false,
    });
  }
}

function addWing(stars: StarSpec[], side: number, rng: Random): void {
  const shoulder = { x: side * 0.34, y: 0.12 };
  const delay = side < 0 ? 0.43 : 0.57;
  const carrier = comet(shoulder, { x: side * 1.59, y: 1.29 }, delay, 0.58, 0.34, 'white', rng);
  stars.push(carrier);
  shed(stars, carrier, 0.61, 27, rng);

  // Each fan opens at a different point on the leading comet's flight.
  // The inner feathers curl down, while later comets reach the upper tips.
  for (const [fan, palette] of WING_COLORS.entries()) {
    const age = 0.10 + fan * 0.113;
    const from = shellPosition(carrier, age);
    for (const [plume, color] of palette.entries()) {
      const fraction = plume / (palette.length - 1);
      const jetDelay = carrier.delay + age + rng() * 0.16;
      const wingX = 0.76 + fan * 0.36 + fraction * (0.53 + 0.19 * fan);
      const wingY = -0.66 + fan * 0.32 + fraction * (0.48 + 0.17 * fan);
      const to = {
        x: side * (wingX + (rng() - 0.5) * 0.23),
        y: wingY + (side > 0 ? 0.16 : 0) + (rng() - 0.5) * 0.24,
      };
      const flight = 0.46 + fan * 0.045 + fraction * 0.14;
      const feather = comet(from, to, jetDelay, flight, 0.38 + rng() * 0.24, color, rng);
      stars.push(feather);
      shed(stars, feather, flight + 0.16, 9 + fan, rng);
    }
  }
}

function addTail(stars: StarSpec[], rng: Random): void {
  for (const [i, color] of TAIL_COLORS.entries()) {
    const width = i / (TAIL_COLORS.length - 1) - 0.5;
    const runner = comet({ x: 0.46 + width * 0.35, y: -0.42 },
      { x: 1.27 + width * 0.78, y: -1.51 + width * 0.43 },
      0.15 + rng() * 0.16, 0.58, 0.58, color, rng);
    stars.push(runner);
    shed(stars, runner, 0.63, 19, rng);

    const turn = 0.47 + rng() * 0.19;
    const lower = comet(shellPosition(runner, turn),
      { x: -0.94 + width * 2.12, y: -4.16 + Math.abs(width) * 1.48 },
      runner.delay + turn, 1.02 + rng() * 0.19, 0.58, color, rng);
    stars.push(lower);
    shed(stars, lower, 1.13, 21, rng);

    if (i % 3 === 1) {
      const split = 0.81 + rng() * 0.14;
      const tip = comet(shellPosition(lower, split), { x: -0.18 + width * 0.82, y: -4.93 + width * 0.44 },
        lower.delay + split, 0.61 + rng() * 0.15, 0.52, color, rng);
      stars.push(tip);
      shed(stars, tip, 0.68, 13, rng);
    }
  }
}

export function buildPhoenixBurst(rng: Random): ShowBurst {
  const stars: StarSpec[] = [];
  const profile = buildPhoenixPaths().filter(path => path.part === 'body');
  // A brief upward spray picks out the head and breast. These loose embers
  // keep their individual momentum as the wing and tail comets leave the core.
  for (const { color, points } of profile) {
    for (let i = 0; i < points.length; i += 2) {
      const p = points[i];
      const spread = (rng() - 0.5) * 0.12;
      stars.push({
        x: p.x + spread, y: p.y - 0.26 + (rng() - 0.5) * 0.08,
        vx: 0.09 * p.x + spread, vy: 0.39 + rng() * 0.42, vz: (rng() - 0.5) * 0.31,
        color, rgb: PHOENIX_RGB[color] ?? COLOR_BY_ID[color].rgb,
        kind: 'botan', size: 0.023 + rng() * 0.023,
        delay: 0.06 + 0.15 * (p.y + 0.9) + rng() * 0.11, life: 5.75 + rng() * 0.97,
        intensity: 7 + rng() * 6, trail: 0.17 + rng() * 0.24, streak: 23,
        gravity: 0.022 + rng() * 0.019, seed: rng(), hold: false,
      });
    }
  }
  addTail(stars, rng);
  addWing(stars, -1, rng);
  addWing(stars, 1, rng);
  return { stars, colors: [...new Set(stars.map(star => star.color))] };
}
