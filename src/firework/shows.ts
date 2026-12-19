import catalog from '../../shared/firework-catalog.json';
import { buildHalo, buildSatellite, buildShapeStars, mulberry32 } from './compiler';
import { solveInitialVelocity } from './physics';
import {
  SPHERE_SHOW_PREVIEW,
  buildAuroraSphereBurst,
  buildClusterShellBurst,
  buildCrimsonWillowBurst,
  buildDottedPistilBurst,
  buildGoldChrysanthemumBurst,
} from './shells';
import { buildShapePreset } from '../presets';
import {
  BURST_TIME,
  SHOW_DURATION,
  type ColorId,
  type FireworkSpec,
  type ShowBurst,
  type StarSpec,
  type Stroke,
} from './types';

export interface ShowPart {
  /** Traced shape assembled at the peak. Provide either strokes or burst. */
  strokes?: Stroke[];
  /** Procedural free-flying burst centred on the part origin. */
  burst?: (rng: () => number) => ShowBurst;
  /** Burst centre in world units; (0, 0) is where a canvas drawing lands. */
  x: number;
  y: number;
  /** Seconds after the first shell bursts. */
  delay: number;
  scale?: number;
  /** Thin the part evenly so a side shell stays cheap. */
  maxStars?: number;
}

export interface ShowSatellite {
  delay: number;
  x: number;
  y: number;
  flare: number;
  palette: ColorId[];
}

export interface StagedShow {
  id: string;
  name: string;
  /** Name of the main shape when it is played on its own. */
  shapeName: string;
  hint: string;
  parts: ShowPart[];
  satellites: ShowSatellite[];
  halo: ColorId[];
  /** Optional 2D preview for the inspiration card; defaults to the first part's strokes. */
  preview?: Stroke[];
  /** Use live-style free-star physics and glow for procedural bursts. */
  liveFx?: boolean;
  /** Seconds after the last shell bursts when the photo is taken. */
  peakDelay?: number;
  /** Optional total show length; defaults to the single-shell duration plus part delays. */
  duration?: number;
}

/** Photo moment after the first burst: every shell has landed and the first one still glows. */
const SHOW_PEAK_DELAY = 1.55;

type ShowDefinition = Omit<StagedShow, 'id' | 'name' | 'shapeName' | 'hint'>;

// Metadata lives in shared/firework-catalog.json so the live server, operator
// console and desktop app all list the same shows. Add a definition here and a
// matching catalog entry to expose a new staged show everywhere.
const SHOW_DEFINITIONS: Record<string, ShowDefinition> = {
  tree: {
    parts: [
      { strokes: buildShapePreset('tree', 'gold', 'botan'), x: 0, y: 0, delay: 0 },
      { strokes: buildShapePreset('star', 'gold', 'kiku'), x: -2.25, y: 2.95, delay: 0.5, scale: 0.3, maxStars: 260 },
      { strokes: buildShapePreset('star', 'yellow', 'kiku'), x: 2.25, y: 2.95, delay: 0.7, scale: 0.3, maxStars: 260 },
    ],
    satellites: [
      { delay: 0.95, x: -2.7, y: 0.9, flare: 1.3, palette: ['gold', 'white', 'green'] },
      { delay: 1.3, x: 2.7, y: 0.8, flare: 1.25, palette: ['gold', 'yellow', 'red'] },
    ],
    halo: ['gold', 'white', 'green'],
  },
  'heart-deluxe': {
    parts: [
      { strokes: buildShapePreset('heart-deluxe', 'pink', 'kiku'), x: 0, y: 0, delay: 0 },
      { strokes: buildShapePreset('heart', 'pink', 'kiku'), x: -2.56, y: -4.68, delay: 0.55, scale: 0.19, maxStars: 240 },
      { strokes: buildShapePreset('heart', 'pink', 'kiku'), x: 2.56, y: -4.68, delay: 0.7, scale: 0.19, maxStars: 240 },
    ],
    satellites: [
      { delay: 0.9, x: -2.75, y: 2.6, flare: 1.3, palette: ['pink', 'white', 'gold'] },
      { delay: 1.2, x: 2.75, y: 2.4, flare: 1.25, palette: ['pink', 'white', 'violet'] },
    ],
    halo: ['pink', 'white', 'gold'],
  },
  phoenix: {
    parts: [
      { strokes: buildShapePreset('phoenix', 'gold', 'kiku'), x: 0, y: 0, delay: 0 },
      { strokes: buildShapePreset('sparkle', 'gold', 'kiku'), x: -2.6, y: -0.6, delay: 0.55, scale: 0.2, maxStars: 240 },
      { strokes: buildShapePreset('sparkle', 'orange', 'kiku'), x: 2.6, y: -0.6, delay: 0.7, scale: 0.2, maxStars: 240 },
    ],
    satellites: [
      { delay: 0.95, x: -2.7, y: 1.4, flare: 1.3, palette: ['gold', 'orange', 'white'] },
      { delay: 1.3, x: 2.7, y: 1.2, flare: 1.25, palette: ['gold', 'yellow', 'violet'] },
    ],
    halo: ['gold', 'orange', 'white'],
  },
  'sphere-bloom': {
    parts: [
      {
        x: 0,
        y: -1.35,
        delay: 0,
        scale: 1.25,
        burst: (rng) => buildGoldChrysanthemumBurst(rng),
      },
      {
        x: 0.05,
        y: -1.2,
        delay: 1.32,
        scale: 1.25,
        burst: (rng) => buildDottedPistilBurst(rng),
      },
      {
        x: -0.05,
        y: -1.45,
        delay: 2.66,
        scale: 1.25,
        burst: (rng) => buildClusterShellBurst(rng),
      },
      {
        x: 0.08,
        y: -1.3,
        delay: 4.0,
        scale: 1.25,
        burst: (rng) => buildCrimsonWillowBurst(rng),
      },
      {
        x: -0.04,
        y: -1.27,
        delay: 5.36,
        scale: 1.25,
        burst: (rng) => buildAuroraSphereBurst(rng),
      },
    ],
    satellites: [],
    halo: [],
    preview: SPHERE_SHOW_PREVIEW,
    liveFx: true,
    peakDelay: 1.05,
    duration: 9.5,
  },
};

export const STAGED_SHOWS: StagedShow[] = catalog.shows
  .filter((entry) => {
    if (SHOW_DEFINITIONS[entry.id]) return true;
    console.warn(`[firework] staged show "${entry.id}" has no definition`);
    return false;
  })
  .map((entry) => ({
    id: entry.id,
    name: entry.showName,
    shapeName: entry.shapeName,
    hint: entry.hint,
    ...SHOW_DEFINITIONS[entry.id],
  }));

export function showPreviewStrokes(show: StagedShow): Stroke[] {
  return show.preview ?? show.parts[0]?.strokes ?? [];
}

export interface ShowOptions {
  /** Play only the main shape, without the companion shells and side bursts. */
  single?: boolean;
}

export function buildShow(
  show: StagedShow,
  seed = (Math.random() * 0xffffffff) >>> 0,
  options: ShowOptions = {},
): FireworkSpec {
  const rng = mulberry32(seed);
  const parts = options.single ? show.parts.slice(0, 1) : show.parts;
  const stars: StarSpec[] = [];
  const colors = new Set<ColorId>();
  let sourceCount = 0;
  let hasBurst = false;

  for (const part of parts) {
    const scale = part.scale ?? 1;
    if (part.burst) {
      hasBurst = true;
      const burst = part.burst(rng);
      for (const color of burst.colors) colors.add(color);
      sourceCount += burst.sourceCount ?? burst.stars.length;
      const stride = part.maxStars ? Math.max(1, burst.stars.length / part.maxStars) : 1;
      for (let i = 0; i < burst.stars.length; i += stride) {
        const star = burst.stars[Math.floor(i)];
        stars.push({
          ...star,
          x: part.x + star.x * scale,
          y: part.y + star.y * scale,
          vx: star.vx * scale,
          vy: star.vy * scale,
          size: star.size * (0.6 + 0.4 * scale),
          delay: star.delay + part.delay,
          hold: false,
        });
      }
      continue;
    }
    if (!part.strokes) continue;
    for (const stroke of part.strokes) colors.add(stroke.color);
    sourceCount += part.strokes.length;
    const shape = buildShapeStars(part.strokes, rng, false).stars;
    const stride = part.maxStars ? Math.max(1, shape.length / part.maxStars) : 1;
    for (let i = 0; i < shape.length; i += stride) {
      const star = shape[Math.floor(i)];
      const velocity = solveInitialVelocity(star.x * scale, star.y * scale);
      stars.push({
        ...star,
        x: part.x,
        y: part.y,
        vx: velocity.x,
        vy: velocity.y,
        size: star.size * (0.55 + 0.45 * scale),
        delay: star.delay + part.delay,
      });
    }
  }
  if (show.halo.length) stars.push(...buildHalo(show.halo, rng));

  const lastDelay = Math.max(0, ...parts.map((part) => part.delay));
  return {
    stars,
    satellites: options.single ? [] : show.satellites.map((satellite) =>
      buildSatellite(satellite.delay, satellite.x, satellite.y, satellite.flare, satellite.palette, rng),
    ),
    seed,
    centers: parts.map((part) => ({ x: part.x, y: part.y, delay: part.delay })),
    burstTime: BURST_TIME,
    duration: options.single ? SHOW_DURATION : (show.duration ?? SHOW_DURATION + lastDelay),
    peakDelay: show.peakDelay ?? SHOW_PEAK_DELAY + lastDelay,
    sourceCount,
    colorCount: colors.size,
    title: options.single ? show.shapeName : show.name,
    liveFx: hasBurst || show.liveFx === true,
  };
}
