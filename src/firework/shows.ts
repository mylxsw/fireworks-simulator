import catalog from '../../shared/firework-catalog.json';
import { buildShapeStars, mulberry32 } from './compiler';
import { textVelocity } from './physics';
import { buildPhoenixBurst } from './phoenix';
import {
  SPHERE_SHOW_PREVIEW,
  buildThousandFlowers,
  buildTreeFlowers,
  TREE_REBREAK,
  buildStarRing,
  buildGoldFalls,
  buildSilverWillow,
  buildGlacierWillow,
  shellPreview,
  buildAccentBurst,
  buildCrimsonWillowBurst,
  buildGoldChrysanthemumBurst,
} from './shells';
import { buildChristmasLights, christmasLightsPreview } from './christmas-lights';
import { buildPhoenix, buildShapePreset, buildTree } from '../presets';
import {
  BURST_TIME,
  LIVE_PLAYBACK_TAIL,
  SHOW_DURATION,
  TARGET_Y_OFFSET,
  type ColorId,
  type FireworkSpec,
  type ShowBurst,
  type StarSpec,
  type Stroke,
} from './types';

export interface ShowPart {
  /** Traced shape assembled at the peak. Can share its launch with a delayed burst. */
  strokes?: Stroke[];
  /** Procedural free-flying burst centred on the part origin. */
  burst?: (rng: () => number) => ShowBurst;
  /** Burst centre in world units. */
  x: number;
  y: number;
  /** Seconds after the first shell bursts. */
  delay: number;
  color?: ColorId;
  /** Optional shorter ascent for companion shells. */
  flightTime?: number;
  scale?: number;
  /** Thin the part evenly so a side shell stays cheap. */
  maxStars?: number;
}

export interface StagedShow {
  id: string;
  name: string;
  /** Name of the main shape when it is played on its own. */
  shapeName: string;
  hint: string;
  parts: ShowPart[];
  halo: ColorId[];
  rebreak?: { delay: number; color: ColorId; flare: number; y?: number };
  /** Optional 2D preview for the inspiration card; defaults to the first part's strokes. */
  preview?: Stroke[];
  /** Seconds after the first shell bursts when the photo is taken. */
  peakDelay?: number;
  singlePeakDelay?: number;
  /** Optional total show length; defaults to the single-shell duration. */
  duration?: number;
  /** Visible playback time shared with the live queue. */
  liveSeconds?: number;
  /** Time for the main shell to reach the formation. */
  burstTime?: number;
}

/** Default photo moment for a single shape. */
const SHOW_PEAK_DELAY = 1.55;

type ShowDefinition = Omit<StagedShow, 'id' | 'name' | 'shapeName' | 'hint'>;

// A pair is launched in sequence. The wide framing uses the flanks of the
// stage, while a phone stacks the same shells at different heights.
function pair(x: number, y: number, delay: number, part: Omit<ShowPart, 'x' | 'y' | 'delay'>): ShowPart[] {
  return [-1, 1].map((side, i) => ({ ...part, x: side * x, y, delay: delay + i * 0.22 }));
}

// Compensate for the editor's 2:3 drawing plane and put one tip at the top.
const uprightStar = buildShapePreset('star', 'gold', 'kiku').map(stroke => ({
  ...stroke, points: stroke.points.map(p => ({ ...p, y: (0.12 - p.y) * 2 / 3 })),
}));

function grandShell(burst: NonNullable<ShowPart['burst']>, y: number, peakDelay: number,
  rim: ColorId, core: ColorId, rebreak?: StagedShow['rebreak'], sideDelay = 3.15): ShowDefinition {
  return {
    parts: [
      { x: 0, y, delay: 0, burst },
      ...pair(2.38, -1.85, sideDelay, { scale: 0.38, burst: rng => buildAccentBurst(rng, rim, core) }),
    ],
    halo: [], peakDelay, singlePeakDelay: peakDelay, rebreak,
    preview: shellPreview(burst(mulberry32(23)), peakDelay),
  };
}

const tree = buildTree();
const silverWillowPeak = 1.45;

// Match the catalog shared by the desktop, operator and live server.
const SHOW_DEFINITIONS: Record<string, ShowDefinition> = {
  'ice-bloom': grandShell(buildThousandFlowers, 1.6, 3.12, 'blue', 'white', { delay: 1.52, color: 'blue', flare: 0.28 }),
  'star-ring': grandShell(buildStarRing, 1.15, 2.78, 'violet', 'pink', { delay: 1.76, color: 'violet', flare: 0.83 }),
  'gold-falls': grandShell(buildGoldFalls, 0.45, 2.48, 'gold', 'white', { delay: 1.62, color: 'gold', flare: 0.83 }, 0.48),
  'silver-willow': {
    parts: [{ x: 0, y: 1.68, delay: 0, color: 'silver', burst: buildSilverWillow }],
    halo: [],
    peakDelay: silverWillowPeak,
    singlePeakDelay: silverWillowPeak,
    preview: shellPreview(buildSilverWillow(mulberry32(23)), silverWillowPeak),
  },
  'glacier-willow': {
    parts: [{ x: 0, y: -1.95, delay: 0, color: 'green', burst: buildGlacierWillow }],
    halo: [],
    rebreak: { delay: 2.6, color: 'silver', flare: 0.62, y: 1.72 },
    peakDelay: 7,
    singlePeakDelay: 7,
    preview: shellPreview(buildGlacierWillow(mulberry32(17)), 4.15),
  },
  'christmas-lights': {
    parts: [{ x: 0, y: 0, delay: 0, color: 'silver', burst: buildChristmasLights }],
    halo: [],
    peakDelay: 7.4,
    singlePeakDelay: 7.4,
    preview: christmasLightsPreview(),
  },
  tree: {
    parts: [
      { strokes: tree.strokes, burst: rng => buildTreeFlowers(rng, tree), x: 0, y: 1.9, delay: 0 },
      ...pair(2.38, 3.64, 0.72, { strokes: uprightStar, scale: 0.19, maxStars: 90 }),
      ...pair(3.28, -0.55, 1.68, { burst: rng => buildAccentBurst(rng, 'green', 'red'), scale: 0.35 }),
      { x: 0, y: 3.45, delay: 3.24, scale: 0.84, burst: buildGoldChrysanthemumBurst },
    ],
    halo: ['gold', 'white', 'green'],
    rebreak: { delay: TREE_REBREAK, color: 'gold', flare: 0.42 },
    peakDelay: 1.65,
  },
  'heart-deluxe': {
    parts: [
      { strokes: buildShapePreset('heart-deluxe', 'pink', 'kiku'), x: 0, y: 1.8, delay: 0 },
      ...pair(2.27, -1.85, 0.82, { strokes: buildShapePreset('heart', 'pink', 'kiku'), scale: 0.24, maxStars: 175 }),
      ...pair(2.32, 3.45, 1.96, { burst: rng => buildAccentBurst(rng, 'pink', 'white'), scale: 0.49 }),
    ],
    halo: ['pink', 'white', 'gold'],
    peakDelay: 1.63,
  },
  phoenix: {
    parts: [
      { burst: buildPhoenixBurst, x: 0, y: 0.82, delay: 0 },
      { x: -2.68, y: -0.66, delay: 1.81, flightTime: 0.72, scale: 0.38, burst: rng => buildAccentBurst(rng, 'pink', 'gold') },
      { x: 2.65, y: 0.12, delay: 2.14, flightTime: 0.75, scale: 0.34, burst: rng => buildAccentBurst(rng, 'blue', 'violet') },
      { x: -2.27, y: 3.76, delay: 2.62, flightTime: 0.82, scale: 0.43, burst: rng => buildAccentBurst(rng, 'gold', 'white') },
      { x: 1.89, y: 3.55, delay: 2.90, flightTime: 0.85, scale: 0.33, burst: rng => buildAccentBurst(rng, 'gold', 'orange') },
      { x: 2.68, y: -1.17, delay: 3.28, flightTime: 0.76, scale: 0.39, burst: rng => buildAccentBurst(rng, 'gold', 'pink') },
    ],
    halo: [],
    preview: buildPhoenix(),
    peakDelay: 3.52,
    singlePeakDelay: 2.76,
  },
  'sphere-bloom': {
    parts: [
      { x: 0, y: 0.85, delay: 0, scale: 1.09, burst: buildGoldChrysanthemumBurst },
      ...pair(2.36, -0.85, 1.05, { burst: rng => buildAccentBurst(rng, 'white', 'gold'), scale: 0.39 }),
      { x: 0, y: 1.42, delay: 1.92, scale: 1.18, burst: buildCrimsonWillowBurst },
    ],
    halo: [],
    preview: SPHERE_SHOW_PREVIEW,
    peakDelay: 2.76,
    duration: 6.2,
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
    burstTime: entry.burstTime,
    liveSeconds: entry.displaySeconds === undefined ? undefined : (entry.burstTime ?? BURST_TIME) + entry.displaySeconds,
    ...SHOW_DEFINITIONS[entry.id],
  }));

export function showPreviewStrokes(show: StagedShow): Stroke[] {
  return show.preview ?? show.parts[0]?.strokes ?? [];
}

export interface ShowOptions {
  /** Play only the main shape, without the companion shells and side bursts. */
  single?: boolean;
  aspect?: number;
}

export function buildShow(
  show: StagedShow,
  seed = (Math.random() * 0xffffffff) >>> 0,
  options: ShowOptions = {},
): FireworkSpec {
  const rng = mulberry32(seed);
  const duration = show.liveSeconds === undefined
    ? (options.single ? SHOW_DURATION : (show.duration ?? SHOW_DURATION))
    : show.liveSeconds + LIVE_PLAYBACK_TAIL;
  const parts = options.single ? show.parts.slice(0, 1) : show.parts;
  const stars: StarSpec[] = [];
  const colors = new Set<ColorId>();
  let sourceCount = 0;
  const aspect = options.aspect ?? 0.5625;
  const fit = Math.min(1, aspect / 0.5625);
  const wide = Math.min(1, Math.max(0, (aspect - 0.56) / 1.04));
  const centers = parts.map(part => ({
    x: part.x * fit * (1 + 1.85 * wide),
    y: part.y,
    delay: part.delay,
    color: part.color,
    flightTime: part.flightTime,
  }));

  for (const [index, part] of parts.entries()) {
    const center = centers[index];
    const scale = (part.scale ?? 1) * fit * (part.x ? 1 + wide * 0.82 : 1);
    if (part.burst) {
      const burst = part.burst(rng);
      for (const color of burst.colors) colors.add(color);
      sourceCount += burst.sourceCount ?? burst.stars.length;
      const stride = part.maxStars ? Math.max(1, burst.stars.length / part.maxStars) : 1;
      for (let i = 0; i < burst.stars.length; i += stride) {
        const star = burst.stars[Math.floor(i)];
        stars.push({
          ...star,
          x: center.x + star.x * scale,
          z: (star.z ?? 0) * scale,
          y: center.y + star.y * scale,
          vx: star.vx * scale,
          vy: star.vy * scale,
          vz: star.vz === undefined ? undefined : star.vz * scale,
          path: star.path?.map(frame => ({
            at: frame.at, x: center.x + frame.x * scale, y: center.y + frame.y * scale,
          })),
          size: star.size * (0.6 + 0.4 * scale),
          delay: star.delay + part.delay,
          hold: false,
        });
      }
    }
    if (!part.strokes) continue;
    for (const stroke of part.strokes) colors.add(stroke.color);
    sourceCount += part.strokes.length;
    if (index === 0) {
      // Short-lived spokes reveal the initial break before the shape resolves.
      const opening = buildAccentBurst(rng, show.halo[0], 'white');
      for (const star of opening.stars) {
        if (star.kind !== 'kiku') continue;
        stars.push({ ...star, x: center.x, y: center.y, life: star.life * 0.55,
          vx: star.vx * fit, vy: star.vy * fit, vz: (star.vz ?? 0) * fit });
      }
    }
    const shape = buildShapeStars(part.strokes, rng, false).stars;
    const stride = part.maxStars ? Math.max(1, shape.length / part.maxStars) : 1;
    for (let i = 0; i < shape.length; i += stride) {
      const star = shape[Math.floor(i)];
      // Compensate for the descent of the early stars as later tiers light.
      const delay = star.delay * 0.72;
      const velocity = textVelocity(star.x * scale, (star.y - TARGET_Y_OFFSET) * scale - 0.68 * delay);
      stars.push({
        ...star,
        x: center.x,
        y: center.y,
        vx: velocity.x,
        vy: velocity.y,
        size: star.size * (0.55 + 0.45 * scale),
        intensity: star.intensity * 0.72,
        delay: delay + part.delay,
      });
    }
  }
  return {
    stars,
    // One shared flash and report for the cluster, without another launch.
    satellites: show.rebreak ? [{
      ...show.rebreak, x: centers[0].x, y: show.rebreak.y ?? centers[0].y, stars: [],
    }] : [],
    seed,
    centers,
    burstTime: show.burstTime ?? BURST_TIME,
    duration,
    peakDelay: options.single ? (show.singlePeakDelay ?? SHOW_PEAK_DELAY) : (show.peakDelay ?? SHOW_PEAK_DELAY),
    sourceCount,
    colorCount: colors.size,
    title: options.single ? show.shapeName : show.name,
    liveFx: true,
  };
}
