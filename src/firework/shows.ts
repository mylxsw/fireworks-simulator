import { buildHalo, buildSatellite, buildShapeStars, mulberry32 } from './compiler';
import { solveInitialVelocity } from './physics';
import { buildShapePreset } from '../presets';
import {
  BURST_TIME,
  SHOW_DURATION,
  type ColorId,
  type FireworkSpec,
  type StarSpec,
  type Stroke,
} from './types';

export interface ShowPart {
  strokes: Stroke[];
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
}

/** Photo moment after the first burst: every shell has landed and the first one still glows. */
const SHOW_PEAK_DELAY = 1.55;

export const STAGED_SHOWS: StagedShow[] = [
  {
    id: 'tree',
    name: '圣诞树专场',
    shapeName: '圣诞树',
    hint: '主树 · 双星 · 金色礼花',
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
  {
    id: 'heart-deluxe',
    name: '梦幻爱心专场',
    shapeName: '梦幻爱心',
    hint: '大爱心 · 双心 · 粉色礼花',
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
  {
    id: 'phoenix',
    name: '凤凰专场',
    shapeName: '凤凰',
    hint: '展翅 · 长尾 · 流火礼花',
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
];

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

  for (const part of parts) {
    const shape = buildShapeStars(part.strokes, rng, false).stars;
    const scale = part.scale ?? 1;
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
  stars.push(...buildHalo(show.halo, rng));

  const lastDelay = Math.max(...parts.map((part) => part.delay));
  return {
    stars,
    satellites: options.single ? [] : show.satellites.map((satellite) =>
      buildSatellite(satellite.delay, satellite.x, satellite.y, satellite.flare, satellite.palette, rng),
    ),
    seed,
    centers: parts.map((part) => ({ x: part.x, y: part.y, delay: part.delay })),
    burstTime: BURST_TIME,
    duration: SHOW_DURATION + lastDelay,
    peakDelay: SHOW_PEAK_DELAY + lastDelay,
    sourceCount: parts.reduce((sum, part) => sum + part.strokes.length, 0),
    colorCount: new Set(parts.flatMap((part) => part.strokes.map((stroke) => stroke.color))).size,
    title: options.single ? show.shapeName : show.name,
  };
}
