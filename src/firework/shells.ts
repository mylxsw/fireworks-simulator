import { COLOR_BY_ID, GRAVITY, SPHERE_DRAG, TARGET_TIME, type ColorId, type StarKind, type StarSpec, type Stroke } from './types';
import { TERMINAL_VY } from './physics';
import type { ShowBurst } from './types';
import type { buildTree } from '../presets';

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

function addLayer(stars: StarSpec[], rng: Rng, layer: ShellLayer, spherical = false): void {
  const tilt = spherical ? rng() * Math.PI : 0;
  const sin = Math.sin(tilt);
  const cos = Math.cos(tilt);
  const phase = layer.phase ?? rng() * TAU;
  const spacing = TAU / layer.count;
  for (let i = 0; i < layer.count; i += 1) {
    let angle: number;
    if (spherical) {
      // Golden-angle turns with small packing errors, one point per equal-area band.
      angle = phase + i * 2.39996323 + (rng() - 0.5) * 1.6 / Math.sqrt(layer.count);
    } else if (layer.randomAngle) {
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
    const h = spherical ? 1 - 2 * (i + rng()) / layer.count : 0;
    const radial = speed * Math.sqrt(1 - h * h);
    const y = radial * Math.sin(angle);
    const color = typeof layer.colors === 'function'
      ? layer.colors(i, angle)
      : layer.colors[Math.floor(rng() * layer.colors.length)];
    const delay = layer.delay ? rangeValue(rng, layer.delay) : 0;
    stars.push({
      x: layer.x ?? 0,
      y: layer.y ?? 0,
      vx: Math.cos(angle) * radial,
      // Rotate the shell off the viewing axis and retain a little upward momentum.
      vy: spherical ? y * cos - speed * h * sin + 0.36 : y,
      vz: spherical ? y * sin + speed * h * cos : undefined,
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

// The first break needs its own spokes: the slow-burning carriers alone
// leave a dark gap between the launch flash and the first daughter shells.
function opening(stars: StarSpec[], rng: Rng, colors: ColorId[]): void {
  addLayer(stars, rng, {
    count: 260, speed: [3.6, 5.3], colors, kind: 'kiku',
    size: [0.059, 0.088], life: [1.18, 1.96], intensity: [6.8, 9.4],
    trail: [0.38, 0.66], gravity: 0.085, streak: 44,
  }, true);
  addLayer(stars, rng, {
    count: 105, speed: [1.35, 3.25], colors, kind: 'botan',
    size: [0.075, 0.115], life: [1.16, 1.8], intensity: [7, 11],
    trail: 0.16, gravity: 0.08, delay: [0.25, 0.63],
  }, true);
}

// A charge inherits the carrier's position and residual velocity at ignition.
// Group the petals into one moving flower, with a short bright pistil.
function splitCharge(stars: StarSpec[], rng: Rng, carrier: StarSpec, age: number,
  style: 'ice' | 'orbit' | 'falls', color: ColorId): void {
  const origin = shellPosition(carrier, age);
  const drag = Math.exp(-SPHERE_DRAG * age);
  const fall = -GRAVITY * (carrier.gravity ?? 1) / SPHERE_DRAG;
  const delay = carrier.delay + age;
  const cascade = style === 'falls';
  const radius = (cascade ? 1.42 : style === 'orbit' ? 1.38 : 1.55) * (0.77 + rng() * 0.47);
  const petals: StarSpec[] = [];
  addLayer(petals, rng, {
    count: cascade ? 58 : 40, speed: [radius * 0.8, radius * 1.12],
    colors: [color, color, color, 'white'], kind: 'kiku',
    size: [0.045, 0.069], life: cascade ? [0.94, 1.46] : [1.95, 2.72],
    intensity: cascade ? [6.4, 9.1] : [5.4, 8.6], trail: [0.46, 0.85],
    gravity: cascade ? [0.12, 0.2] : [0.05, 0.095], streak: 32,
  }, true);
  for (const petal of petals) {
    Object.assign(petal, origin);
    petal.delay = delay;
    petal.vx += carrier.vx * drag;
    // A small upward kick lets the falling charges flower before they drop.
    petal.vy += fall + (carrier.vy - fall) * drag + (cascade ? 0.26 : 0);
    petal.vz = (petal.vz ?? 0) + (carrier.vz ?? 0) * drag;
    petal.coolBlue = style === 'ice';
    stars.push(petal);
  }
  stars.push({ ...petals[0], vx: 0, vy: 0, vz: 0, size: 0.155, life: 0.45,
    intensity: 10, trail: 0, coolBlue: false, color: 'white', rgb: COLOR_BY_ID.white.rgb });
}

export function buildThousandFlowers(rng: Rng): ShowBurst {
  const stars: StarSpec[] = [];
  opening(stars, rng, ['gold', 'pink', 'white', 'green', 'red']);
  const carriers: StarSpec[] = [];
  addLayer(carriers, rng, {
    count: 84, speed: [3.65, 4.88], colors: ['gold', 'white'], kind: 'kiku',
    size: [0.05, 0.067], life: [1.4, 3.05], intensity: [4, 6], trail: 0.36,
    gravity: 0.045, streak: 42,
  }, true);
  for (const carrier of carriers) {
    stars.push(carrier);
    splitCharge(stars, rng, carrier, carrier.life - 0.34, 'ice', 'white');
  }
  return { stars, colors: [...uniqueColors(stars), 'blue'] };
}

export const TREE_REBREAK = 1.93;

export function buildTreeFlowers(rng: Rng, { bulbs, tipY }: ReturnType<typeof buildTree>): ShowBurst {
  const stars: StarSpec[] = [];
  // The traced tree is already descending when each light leaves its branch.
  function launch(x: number, y: number, delay: number, vx: number, vy: number, vz: number,
    age: number, color: ColorId) {
    const charge: StarSpec = {
      x, y: y + TERMINAL_VY * (delay - TARGET_TIME), vx, vy, vz,
      kind: 'kiku', color, rgb: COLOR_BY_ID[color].rgb, delay, seed: rng(),
      size: 0.092, life: age + 0.2, intensity: 5, trail: 0.48, gravity: 0.06,
      streak: 32, hold: false,
    };
    stars.push(charge);
    splitCharge(stars, rng, charge, age, color === 'blue' ? 'ice' : 'orbit', color);
  }

  for (const { x, y, tier, color } of bulbs) {
    const delay = TREE_REBREAK - 0.32 + (4 - tier) * 0.16 + rng() * 0.11;
    launch(x, y, delay, x * 0.82, 0.35 + rng(), (rng() - 0.5) * 3,
      0.32 + rng() * 0.12, color);
  }
  // The topper fans out above the branches, then splits at the ends of its rays.
  for (let i = 0; i < 16; i++) {
    const angle = TAU * i / 16;
    launch(0, tipY, 2.38 + rng() * 0.08, Math.cos(angle) * 5.65,
      Math.sin(angle) * 2.85 - 0.65, Math.sin(angle * 3) * 2.5,
      0.54 + rng() * 0.16, i % 2 ? 'gold' : 'blue');
  }
  return { stars, colors: uniqueColors(stars) };
}

export function buildStarRing(rng: Rng): ShowBurst {
  const stars: StarSpec[] = [];
  addLayer(stars, rng, {
    count: 280, speed: [2.75, 3.8], colors: ['violet', 'pink', 'blue'], kind: 'kiku',
    size: [0.057, 0.08], life: [1.23, 1.72], intensity: [5.5, 8], trail: 0.42, gravity: 0.095,
  }, true);
  // Break a silver-violet chrysanthemum through the centre of the two rings.
  addLayer(stars, rng, {
    count: 318, speed: [2.45, 3.68], colors: ['pink', 'violet', 'white'], kind: 'kiku',
    size: [0.053, 0.079], life: [1.82, 2.58], intensity: [6.8, 9.2], trail: 0.58,
    gravity: 0.09, delay: [1.76, 1.81],
  }, true);
  // Two fine annuli share a tilted orbital plane, in front of and behind the core.
  for (const [index, speed] of [4.53, 5.18].entries()) {
    const ring: StarSpec[] = [];
    addLayer(ring, rng, {
      count: 145, speed: [speed, speed + 0.12], colors: index === 0 ? ['gold'] : ['white', 'blue'],
      kind: 'botan', size: [0.044, 0.066], life: [2.25, 3.35], intensity: [4, 6],
      trail: 0.11, gravity: 0.066, delay: [0.1, 0.15],
    });
    for (const [i, star] of ring.entries()) {
      const { vx, vy } = star;
      star.vx = 0.87 * vx - 0.17 * vy;
      star.vy = 0.49 * vx + 0.30 * vy + 0.64;
      star.vz = 0.94 * vy;
      // Two tight waves give the outer flowers space to open after the flash.
      if (i % 5 === 0) {
        const age = 1.76 + index * 0.42 + rng() * 0.18 - star.delay;
        star.life = age + 0.38;
        splitCharge(stars, rng, star, age, 'orbit', index === 0 ? 'pink' : 'violet');
      }
      stars.push(star);
    }
  }
  return { stars, colors: uniqueColors(stars) };
}

export function buildGoldFalls(rng: Rng): ShowBurst {
  const stars: StarSpec[] = [];
  // A fan opens from one point. Leave the lower sky empty for the waterfall.
  addLayer(stars, rng, {
    count: 172, speed: [2.4, 4.9], colors: ['gold', 'yellow', 'white'],
    kind: 'kiku', size: [0.047, 0.076], life: [0.78, 1.38], intensity: [5, 8],
    trail: [0.28, 0.57], gravity: 0.12, streak: 44, angleRange: [0.04, Math.PI - 0.04],
  });
  // A shallow arch, spaced across the screen rather than in angle, keeps
  // the tips distinct. Its centre breaks first, followed by both wings.
  for (let i = -8; i <= 8; i++) {
    const u = i / 8;
    const age = 1.54 + Math.abs(u) * 0.34 + rng() * 0.05;
    const tip: StarSpec = {
      x: 0, y: 0, vx: u * 4.48, vy: 5.6 - 2.3 * u * u, vz: Math.sin(2.4 * i) * 0.86,
      color: 'gold', rgb: COLOR_BY_ID.gold.rgb, kind: 'willow', seed: rng(),
      life: age + 0.18, size: 0.09, intensity: 5.2, trail: 0.8, streak: 54,
      delay: 0, hold: false, gravity: 0.095,
    };
    stars.push(tip);
    for (let j = 0; j < 14; j++) {
      const speed = 0.68 + rng() * 0.32;
      stars.push({ ...tip, seed: rng(), size: 0.044, intensity: 2.3, life: age,
        vx: tip.vx * speed + rng() * 0.1, vy: tip.vy * speed, trail: 0.37 });
    }
    splitCharge(stars, rng, tip, age, 'falls', 'gold');
    const origin = shellPosition(tip, age);
    // Each spray separates into narrow streams. Stagger release along each
    // stream so the tops still glitter while the first embers reach the sea.
    for (let j = -5; j <= 5; j++) {
      const vx = j * 0.15 + u * 0.26;
      const vy = 1.24 - j * j * 0.046;
      const gravity = 0.4 + rng() * 0.14;
      for (let k = 0; k < 8; k++) {
        stars.push({ ...tip, ...origin, seed: rng(), gravity,
          vx: vx + rng() * 0.07, vy: vy + rng() * 0.36, vz: rng() - 0.5,
          size: k === 0 ? 0.057 : 0.032, intensity: k === 0 ? 3.6 : 1.72,
          delay: age + k * 0.214 + rng() * 0.08, life: 3.24 + rng() * 0.42 - k * 0.19,
          trail: k === 0 ? 1.04 : 0.36, streak: 68,
        });
      }
    }
  }
  return { stars, colors: uniqueColors(stars) };
}

export function buildSilverWillow(rng: Rng): ShowBurst {
  const stars: StarSpec[] = [];
  // The outer sphere opens in one break and keeps burning as it turns down.
  addLayer(stars, rng, {
    count: 385, speed: [3.67, 4.1], colors: ['silver'], kind: 'willow',
    size: [0.025, 0.039], life: [7.05, 9.15], intensity: [3.4, 6],
    trail: [1.95, 2.85], gravity: [0.027, 0.065], streak: 76, delay: [0, 0.035],
  }, true);
  // Shorter inner spokes fill the initial break and open up the centre as they fade.
  addLayer(stars, rng, {
    count: 170, speed: [1.4, 3.64], colors: ['silver'], kind: 'kiku',
    size: [0.025, 0.037], life: [3.7, 7.2], intensity: [2.4, 5],
    trail: [1.25, 2.05], gravity: [0.03, 0.066], streak: 62,
  }, true);
  for (const star of stars) star.sphereDrag = 0.83;
  return { stars, colors: ['silver'] };
}

export function buildGlacierWillow(rng: Rng): ShowBurst {
  const stars: StarSpec[] = [];
  addLayer(stars, rng, {
    count: 28, speed: [0.6, 1.45], colors: ['green', 'silver'], kind: 'kiku',
    size: [0.034, 0.056], life: [0.53, 0.88], intensity: [4.8, 7.6],
    trail: 0.16, gravity: 0.12, streak: 24,
  }, true);
  for (let tier = 0; tier < 3; tier++) {
    addLayer(stars, rng, {
      count: 30, y: 0.75 + tier * 0.69, speed: [0.95, 1.55 - tier * 0.12],
      colors: ['silver', 'silver', 'blue'], kind: 'kiku', size: [0.029, 0.044],
      life: [0.96, 1.46], intensity: [4.2, 7.4], trail: [0.22, 0.44], gravity: 0.13,
      angleRange: [0.08, Math.PI - 0.08], streak: 25,
      delay: [0.28 + tier * 0.47, 0.31 + tier * 0.47],
    });
  }
  for (let i = 0; i < 7; i++) {
    stars.push({
      x: 0, y: 0, vx: 0, vy: 0, color: 'silver', rgb: COLOR_BY_ID.silver.rgb,
      kind: 'botan', size: 0.049 - i * 0.003, life: 2.72 - i * 0.033,
      intensity: 5.9 - i * 0.54, trail: 0, delay: i * 0.033, seed: rng(),
      path: [{ at: 0, x: 0, y: 0 }, { at: 0.35, x: 0, y: 0.79 },
        { at: 1.28, x: 0.014, y: 2.14 }, { at: 2.55, x: 0, y: 3.67 }],
    });
  }

  const canopy = buildSilverWillow(rng).stars;
  addLayer(canopy, rng, {
    count: 185, speed: [2.8, 3.72], colors: ['silver'], kind: 'kiku',
    size: [0.025, 0.034], life: [7.1, 8.6], intensity: [3.5, 5.4],
    trail: [1.15, 1.95], gravity: [0.039, 0.067], streak: 62,
  }, true);
  for (const star of canopy) {
    const violet = rng() < 0.24;
    star.y += 3.67;
    star.delay += 2.6;
    star.life = Math.max(5.45 + rng() * 0.65, star.life * 0.74);
    star.sphereDrag = 0.9;
    star.intensity *= 1.27;
    star.cooling = {
      at: 3.31 + rng() * 0.48,
      rgb: violet ? [0.54, 0.53, 1] : [0.19 + rng() * 0.14, 0.48 + rng() * 0.27, 1],
    };
    stars.push(star);
  }
  return { stars, colors: ['green', 'silver', 'blue', 'violet'] };
}

export function shellPosition(star: StarSpec, t: number) {
  const drag = star.sphereDrag ?? SPHERE_DRAG;
  const travel = -Math.expm1(-drag * t) / drag;
  const fall = -GRAVITY * (star.gravity ?? 1) / drag;
  return {
    x: star.x + star.vx * travel,
    y: star.y + star.vy * travel + fall * (t - travel),
    z: (star.z ?? 0) + (star.vz ?? 0) * travel,
  };
}

export function shellPreview(burst: ShowBurst, peak: number): Stroke[] {
  const strokes: Stroke[] = [];
  for (const star of burst.stars) {
    const age = peak - star.delay;
    if (age <= 0 || age >= star.life) continue;
    const { x, y } = shellPosition(star, age);
    strokes.push(dotStroke([{ x: x * 0.21, y: y * 0.21, w: 0.02 }], star.coolBlue ? 'blue' : star.color, star.kind, 0.02));
  }
  return strokes;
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

/** Small double-break companion with a late coloured core and falling gold tips. */
export function buildAccentBurst(rng: Rng, rim: ColorId, core: ColorId): ShowBurst {
  const stars: StarSpec[] = [];
  addLayer(stars, rng, {
    count: 94, speed: [4.8, 5.5], colors: [rim, rim, 'gold'],
    kind: 'kiku', size: [0.059, 0.085], life: [1.25, 1.9], intensity: [4, 6],
    trail: [0.17, 0.28], gravity: [0.08, 0.14], delay: [0, 0.04], streak: 30,
  }, true);
  addLayer(stars, rng, {
    count: 44, speed: [2.1, 2.95], colors: [core, core, 'white'],
    kind: 'botan', size: [0.068, 0.092], life: [0.85, 1.28], intensity: [4.6, 6.8],
    trail: 0.06, gravity: 0.08, delay: [0.14, 0.22], streak: 9,
  }, true);
  addLayer(stars, rng, {
    count: 21, speed: [4.9, 5.45], colors: ['gold'],
    kind: 'willow', size: [0.045, 0.068], life: [1.8, 2.6], intensity: [3.8, 5],
    trail: [0.23, 0.36], gravity: [0.14, 0.21], streak: 36,
  }, true);
  return { stars, colors: uniqueColors(stars) };
}

export function buildGoldChrysanthemumBurst(rng: Rng): ShowBurst {
  const stars: StarSpec[] = [];
  addLayer(stars, rng, {
    count: 268, speed: [5.14, 5.62], colors: ['gold', 'gold', 'yellow', 'white'],
    kind: 'kiku', size: [0.047, 0.064], life: [1.58, 2.22], intensity: [3.8, 5.7],
    trail: [0.16, 0.29], gravity: [0.115, 0.16], delay: [0, 0.038], streak: 36,
  }, true);
  addLayer(stars, rng, {
    count: 83, speed: [2.65, 3.18], colors: ['orange', 'gold'],
    kind: 'botan', size: [0.05, 0.068], life: [1.02, 1.49], intensity: [3, 4.6],
    trail: [0.04, 0.11], gravity: 0.135, delay: [0.025, 0.07], streak: 9,
  }, true);
  addLayer(stars, rng, {
    count: 46, speed: [4.9, 5.48], colors: ['gold', 'yellow'],
    kind: 'willow', size: [0.04, 0.054], life: [2.05, 2.86], intensity: [3, 4.5],
    trail: [0.25, 0.4], gravity: [0.18, 0.25], delay: [0, 0.05], streak: 38,
  }, true);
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

export function buildCrimsonWillowBurst(rng: Rng): ShowBurst {
  const stars: StarSpec[] = [];
  addLayer(stars, rng, {
    count: 264, speed: [4.08, 4.42], colors: ['red', 'red', 'red', 'orange'],
    kind: 'botan', size: [0.069, 0.087], life: [1.5, 2.03], intensity: [5.2, 7.2],
    trail: [0.055, 0.13], gravity: [0.12, 0.16], delay: [0.01, 0.06], streak: 12,
  }, true);
  addLayer(stars, rng, {
    count: 124, speed: [5.25, 5.65], colors: ['gold', 'gold', 'yellow'],
    kind: 'willow', size: [0.045, 0.066], life: [2.2, 3.13], intensity: [3.75, 5.6],
    trail: [0.24, 0.42], gravity: [0.18, 0.265], delay: [0, 0.043], streak: 42,
  }, true);
  addLayer(stars, rng, {
    count: 54, speed: [1.88, 2.36], colors: ['yellow', 'white'],
    kind: 'kiku', size: [0.04, 0.056], life: [0.84, 1.24], intensity: [2.6, 4.2],
    trail: [0.075, 0.14], gravity: 0.15, delay: [0.035, 0.09], streak: 14,
  }, true);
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
