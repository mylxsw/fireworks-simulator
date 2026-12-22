import fireworkCatalog from '../shared/firework-catalog.json';
import {
  COLOR_BY_ID,
  WORLD_SCALE_X,
  WORLD_SCALE_Y,
  type ColorId,
  type StarKind,
  type Stroke,
  type StrokePoint,
} from './firework/types';

export type ShapeId =
  | 'heart'
  | 'star'
  | 'wreath'
  | 'smile'
  | 'moon'
  | 'sparkle'
  | 'tree'
  | 'heart-deluxe'
  | 'phoenix';

export interface ShapePreset {
  id: ShapeId;
  name: string;
  hint: string;
}

export const SHAPE_PRESETS: ShapePreset[] = [
  { id: 'heart', name: '心形', hint: '双层心跳' },
  { id: 'star', name: '星芒', hint: '五角星' },
  { id: 'wreath', name: '花环', hint: '环形礼赞' },
  { id: 'smile', name: '笑脸', hint: '今晚开心' },
  { id: 'moon', name: '弯月', hint: '月亮与星' },
  { id: 'sparkle', name: '闪星', hint: '四芒光' },
  { id: 'tree', name: '圣诞树', hint: '彩灯次第点亮' },
  { id: 'heart-deluxe', name: '梦幻爱心', hint: '云朵边 · 双心' },
  { id: 'phoenix', name: '凤凰', hint: '展翅 · 长尾' },
];

export type TextFont = 'song' | 'kai' | 'hei' | 'yuan' | 'xing' | 'li';
export type TextLayout = 'row' | 'column' | 'arc';

export interface TextFontOption {
  id: TextFont;
  name: string;
  hint: string;
  family: string;
  weight: number;
}

export const TEXT_FONTS: TextFontOption[] = fireworkCatalog.fonts.map((font) => ({
  id: font.id as TextFont,
  name: font.name,
  hint: font.hint,
  family: font.family,
  weight: font.weight,
}));

export function resolveTextFont(font: unknown): TextFont {
  return TEXT_FONTS.some((item) => item.id === font)
    ? (font as TextFont)
    : TEXT_FONTS[0]?.id ?? 'song';
}

export interface TextLayoutOption {
  id: TextLayout;
  name: string;
}

export const TEXT_LAYOUTS: TextLayoutOption[] = [
  { id: 'row', name: '横排' },
  { id: 'column', name: '竖排' },
  { id: 'arc', name: '弧形' },
];

const DOT_WIDTH = 0.013;
const TEXT_W = 640;
const TEXT_H = 960;
const DOT_STEPS = [5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 17, 19, 21];
const graphemeSegmenter =
  typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('zh', { granularity: 'grapheme' })
    : null;

function splitGraphemes(value: string): string[] {
  if (!value) return [];
  if (graphemeSegmenter) {
    return Array.from(graphemeSegmenter.segment(value), (part) => part.segment);
  }
  return Array.from(value);
}

function tokenizeRow(text: string): string[] {
  const tokens: string[] = [];
  let word = '';
  const flushWord = (): void => {
    if (!word) return;
    tokens.push(word);
    word = '';
  };
  for (const grapheme of splitGraphemes(text)) {
    if (/^[A-Za-z0-9]$/.test(grapheme)) {
      word += grapheme;
      continue;
    }
    if ((grapheme === "'" || grapheme === '’' || grapheme === '-') && word) {
      word += grapheme;
      continue;
    }
    flushWord();
    if (/^\s+$/.test(grapheme)) {
      const previous = tokens[tokens.length - 1];
      if (previous && /^\s+$/.test(previous)) tokens[tokens.length - 1] = previous + grapheme;
      else tokens.push(grapheme);
    } else {
      tokens.push(grapheme);
    }
  }
  flushWord();
  return tokens;
}

function point(x: number, y: number, w: number): StrokePoint {
  return { x, y, w };
}

interface StrokeTiming {
  boost?: number;
  delay?: number;
  sweep?: number;
}

function lineStroke(
  points: StrokePoint[],
  color: ColorId,
  kind: StarKind,
  width: number,
  timing: StrokeTiming = {},
): Stroke {
  return {
    points: points.map((p) => ({ ...p, w: p.w || width })),
    color,
    kind,
    width,
    ...timing,
  };
}

function dotStroke(
  points: StrokePoint[],
  color: ColorId,
  kind: StarKind,
  timing: StrokeTiming = {},
): Stroke {
  return {
    points,
    color,
    kind,
    width: DOT_WIDTH,
    mode: 'dots',
    ...timing,
  };
}

/** Deal dots round-robin into one stroke per color so each color keeps its own rank. */
function dotStrokes(
  points: StrokePoint[],
  colors: ColorId[],
  kind: StarKind,
  timing: StrokeTiming = {},
): Stroke[] {
  const groups = new Map<ColorId, StrokePoint[]>();
  points.forEach((p, index) => {
    const color = colors[index % colors.length];
    const group = groups.get(color);
    if (group) group.push(p);
    else groups.set(color, [p]);
  });
  return [...groups].map(([color, list]) => dotStroke(list, color, kind, timing));
}

function circlePoints(
  cx: number,
  cy: number,
  radius: number,
  from: number,
  to: number,
  steps: number,
  width: number,
): StrokePoint[] {
  const points: StrokePoint[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const angle = from + ((to - from) * i) / steps;
    points.push(point(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius, width));
  }
  return points;
}

type Pt = [number, number];

function quadAt(p0: Pt, p1: Pt, p2: Pt, t: number): Pt {
  const u = 1 - t;
  return [
    u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
    u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1],
  ];
}

function quadPoints(p0: Pt, p1: Pt, p2: Pt, steps: number, width: number): StrokePoint[] {
  const points: StrokePoint[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const [x, y] = quadAt(p0, p1, p2, i / steps);
    points.push(point(x, y, width));
  }
  return points;
}

function cubicPoints(
  p0: Pt,
  p1: Pt,
  p2: Pt,
  p3: Pt,
  steps: number,
  width: number,
): StrokePoint[] {
  const points: StrokePoint[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const u = 1 - t;
    const a = u * u * u;
    const b = 3 * u * u * t;
    const c = 3 * u * t * t;
    const d = t * t * t;
    points.push(
      point(
        a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
        a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1],
        width,
      ),
    );
  }
  return points;
}

/** Classic heart curve: x ∈ [-1, 1], y ∈ [-1, 0.71] before scaling. */
function heartAt(t: number, sx: number, sy: number): Pt {
  const hx = 16 * Math.sin(t) ** 3;
  const hy = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
  return [(hx / 17) * sx, (hy / 17) * sy];
}

function heartPoints(
  cx: number,
  cy: number,
  sx: number,
  sy: number,
  rotation: number,
  steps: number,
  width: number,
): StrokePoint[] {
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const points: StrokePoint[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const [x, y] = heartAt((i / steps) * Math.PI * 2, sx, sy);
    points.push(point(cx + x * cos - y * sin, cy + x * sin + y * cos, width));
  }
  return points;
}

function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The sky stretches the paper vertically by about 1.5, so the fixed-palette shapes below
// are authored wide on paper to land at their intended proportions once they are in the air.
// They stay inside x ∈ [-1, 1] and y ∈ [-1.4, 0.8] so nothing leaves the visible sky.

function buildTree(): Stroke[] {
  const strokes: Stroke[] = [];
  const tiers = 6;
  const ornamentPoints: StrokePoint[] = [];

  for (let i = 0; i < tiers; i += 1) {
    const yTop = 0.56 - i * 0.235;
    const half = 0.17 + i * 0.145;
    const droop = 0.15 + i * 0.012;
    const tipY = yTop - droop;
    const delay = i * 0.06;

    for (const side of [-1, 1]) {
      const start: Pt = [0, yTop];
      const control: Pt = [side * half * 0.55, yTop + 0.03];
      const tip: Pt = [side * half, tipY];
      strokes.push(
        lineStroke(quadPoints(start, control, tip, 26, 0.022), 'green', 'kiku', 0.022, {
          boost: 1.6,
          delay,
          sweep: 0.14,
        }),
      );
      strokes.push(
        lineStroke(
          quadPoints(
            [0, yTop - 0.06],
            [side * half * 0.4, yTop - 0.05],
            [side * half * 0.62, tipY - 0.02],
            16,
            0.016,
          ),
          'green',
          'kiku',
          0.016,
          { boost: 1.5, delay: delay + 0.04 },
        ),
      );
      for (const t of [0.4, 0.6, 0.8, 1]) {
        const [x, y] = quadAt(start, control, tip, t);
        ornamentPoints.push(point(x, y - 0.035, 0.02));
      }
    }

    if (i > 0) {
      strokes.push(
        lineStroke(
          quadPoints([-half * 0.94, tipY], [0, tipY - 0.17], [half * 0.94, tipY], 30, 0.02),
          'gold',
          'botan',
          0.02,
          { boost: 1.4, delay: 0.3 + i * 0.05, sweep: 0.2 },
        ),
      );
    }
  }

  strokes.push(
    ...dotStrokes(ornamentPoints, ['red', 'yellow', 'blue', 'white'], 'botan', {
      boost: 2,
      delay: 0.5,
      sweep: 0.5,
    }),
  );

  const rng = seeded(20251225);
  const snow: StrokePoint[] = [];
  for (let i = 0; i < 18; i += 1) {
    const y = 0.5 - rng() * 1.25;
    const half = Math.min(0.88, 0.17 + ((0.56 - y) / 0.235) * 0.145) * 0.85;
    snow.push(point((rng() * 2 - 1) * half, y, 0.014));
  }
  strokes.push(dotStroke(snow, 'white', 'crackle', { boost: 1.5, delay: 0.75 }));

  const starY = 0.69;
  strokes.push(
    lineStroke([point(0, starY - 0.16, 0.05), point(0, starY + 0.12, 0.05)], 'white', 'botan', 0.05, {
      delay: 0.95,
    }),
    lineStroke([point(-0.12, starY, 0.05), point(0.12, starY, 0.05)], 'white', 'botan', 0.05, {
      delay: 0.95,
    }),
    lineStroke(
      [point(-0.07, starY - 0.07, 0.03), point(0.07, starY + 0.07, 0.03)],
      'yellow',
      'botan',
      0.03,
      { delay: 1.0 },
    ),
    lineStroke(
      [point(-0.07, starY + 0.07, 0.03), point(0.07, starY - 0.07, 0.03)],
      'yellow',
      'botan',
      0.03,
      { delay: 1.0 },
    ),
    dotStroke([point(0, starY, 0.03)], 'white', 'botan', { boost: 2, delay: 1.0 }),
  );

  strokes.push(
    lineStroke([point(0, -0.8, 0.07), point(0, -1.24, 0.07)], 'orange', 'botan', 0.07, {
      boost: 1.4,
      delay: 0.36,
    }),
    lineStroke([point(-0.17, -1.27, 0.045), point(0.17, -1.27, 0.045)], 'orange', 'botan', 0.045, {
      boost: 1.4,
      delay: 0.4,
    }),
  );

  return strokes;
}

/** Garlands sweep across the tree after the green branches open. */
export function buildStageTree(): Stroke[] {
  const strokes = buildTree().filter(s => s.color === 'green' || s.mode === 'dots');
  for (let tier = 0; tier < 5; tier++) {
    const half = 0.21 + tier * 0.15;
    const y = 0.39 - tier * 0.24;
    const side = tier % 2 ? -1 : 1;
    const ribbon = quadPoints([-half * side, y], [0, y - 0.25], [half * side, y - 0.09], 36, 0.023);
    const delay = 0.32 + tier * 0.085;
    strokes.push(lineStroke(ribbon, tier % 2 ? 'red' : 'gold', 'botan', 0.023, { boost: 1.65, delay, sweep: 0.25 }));
    strokes.push(dotStroke(ribbon.filter((_, i) => i % 6 === 2), 'yellow', 'crackle', { boost: 2, delay: delay + 0.22 }));
  }
  const tip = Array.from({ length: 11 }, (_, i) => {
    const angle = Math.PI * (0.5 + i / 5);
    const radius = i % 2 ? 0.29 : 0.66;
    return point(Math.cos(angle) * radius / WORLD_SCALE_X, 0.71 + Math.sin(angle) * radius / WORLD_SCALE_Y, 0.032);
  });
  strokes.push(lineStroke(tip, 'yellow', 'kiku', 0.032, { boost: 2, delay: 0.74 }));
  const base = circlePoints(0, 0, 0.42, 0, Math.PI * 2, 48, 0.02)
    .map(p => ({ ...p, y: -1.05 + p.y * 0.16 }));
  strokes.push(lineStroke(base, 'gold', 'kiku', 0.02, { delay: 0.48, sweep: 0.28 }));
  for (const side of [-1, 1]) {
    strokes.push(lineStroke(quadPoints([side * 0.05, -0.77], [side * 0.04, -0.97], [side * 0.12, -1.05], 14, 0.024),
      'gold', 'willow', 0.024, { delay: 0.42, boost: 1.6 }));
  }
  return strokes;
}

function buildHeartDeluxe(): Stroke[] {
  const strokes: Stroke[] = [];
  const cx = 0;
  const cy = 0.14;
  const sx = 0.94;
  const sy = 0.74;

  strokes.push(
    lineStroke(heartPoints(cx, cy, sx, sy, 0, 160, 0.03), 'pink', 'kiku', 0.03, {
      boost: 1.6,
      sweep: 0.28,
    }),
    lineStroke(heartPoints(cx, cy + 0.01, sx * 0.8, sy * 0.8, 0, 130, 0.022), 'white', 'kiku', 0.022, {
      boost: 1.4,
      delay: 0.06,
      sweep: 0.28,
    }),
    lineStroke(heartPoints(cx, cy + 0.02, sx * 0.6, sy * 0.6, 0, 110, 0.02), 'pink', 'kiku', 0.02, {
      boost: 1.3,
      delay: 0.12,
      sweep: 0.28,
    }),
    lineStroke(
      heartPoints(cx, cy + 0.03, sx * 0.4, sy * 0.4, 0, 90, 0.018),
      'gold',
      'botan',
      0.018,
      { boost: 1.5, delay: 0.18, sweep: 0.24 },
    ),
  );

  // Cloud-puff scallops along the outer edge.
  const puffs = 36;
  for (let k = 0; k < puffs; k += 1) {
    const t = ((k + 0.5) / puffs) * Math.PI * 2;
    // The notch and the bottom tip are too tight for a scallop.
    if (Math.abs(Math.sin(t)) < 0.2) continue;
    const [px, py] = heartAt(t, sx, sy);
    const [qx, qy] = heartAt(t + 0.02, sx, sy);
    const tx = qx - px;
    const ty = qy - py;
    const len = Math.hypot(tx, ty) || 1;
    let nx = ty / len;
    let ny = -tx / len;
    if (nx * px + ny * (py + 0.15) < 0) {
      nx = -nx;
      ny = -ny;
    }
    const base = Math.atan2(ny, nx);
    const radius = 0.052;
    strokes.push(
      lineStroke(
        circlePoints(
          cx + px + nx * radius * 0.2,
          cy + py + ny * radius * 0.2,
          radius,
          base - 1.5,
          base + 1.5,
          12,
          0.018,
        ),
        k % 2 ? 'white' : 'pink',
        'botan',
        0.018,
        { boost: 2, delay: 0.1 + (k % 5) * 0.05 },
      ),
    );
  }

  const rays = 24;
  for (let k = 0; k < rays; k += 1) {
    const angle = (k / rays) * Math.PI * 2 + 0.13;
    const inner = 0.06;
    const outer = 0.17 + ((k * 7) % 5) * 0.035;
    strokes.push(
      lineStroke(
        [
          point(cx + Math.cos(angle) * inner, cy - 0.04 + Math.sin(angle) * inner * 0.8, 0.016),
          point(cx + Math.cos(angle) * outer, cy - 0.04 + Math.sin(angle) * outer * 0.8, 0.012),
        ],
        k % 3 === 0 ? 'white' : 'gold',
        'botan',
        0.014,
        { boost: 2, delay: 0.32 + (k % 4) * 0.05 },
      ),
    );
  }

  for (const side of [-1, 1]) {
    const hx = side * 0.64;
    const hy = -0.84;
    const rotation = side * 0.2;
    const late = side > 0 ? 0.22 : 0;
    strokes.push(
      lineStroke(heartPoints(hx, hy, 0.25, 0.2, rotation, 70, 0.022), 'red', 'kiku', 0.022, {
        boost: 1.6,
        delay: 0.72 + late,
        sweep: 0.2,
      }),
      lineStroke(heartPoints(hx, hy, 0.13, 0.105, rotation, 50, 0.016), 'white', 'botan', 0.016, {
        boost: 1.4,
        delay: 0.85 + late,
      }),
    );
  }

  strokes.push(
    lineStroke(
      cubicPoints([0, -0.56], [0.14, -0.78], [-0.12, -1.02], [0.03, -1.34], 40, 0.03),
      'pink',
      'willow',
      0.03,
      { boost: 1.8, delay: 0.5, sweep: 0.5 },
    ),
  );

  const sparks: StrokePoint[] = [];
  for (let i = 0; i < 10; i += 1) {
    const t = (i + 0.5) / 10;
    sparks.push(
      point((i % 2 ? 1 : -1) * (0.05 + 0.05 * Math.sin(i * 1.7)), -0.62 - t * 0.72, 0.012),
    );
  }
  strokes.push(dotStroke(sparks, 'white', 'crackle', { boost: 1.5, delay: 0.8 }));

  return strokes;
}

/** A feather aimed in world space so the fan stays round once the sky stretches the paper. */
function worldFeather(
  origin: Pt,
  side: number,
  angle: number,
  length: number,
  bow: number,
  steps: number,
  width: number,
): StrokePoint[] {
  const rad = (angle * Math.PI) / 180;
  const tip: Pt = [
    origin[0] + (side * Math.cos(rad) * length) / WORLD_SCALE_X,
    origin[1] + (Math.sin(rad) * length) / WORLD_SCALE_Y,
  ];
  const control: Pt = [
    (origin[0] + tip[0]) / 2 - (side * Math.sin(rad) * bow) / WORLD_SCALE_X,
    (origin[1] + tip[1]) / 2 + (Math.cos(rad) * bow) / WORLD_SCALE_Y,
  ];
  return quadPoints(origin, control, tip, steps, width);
}

export function buildPhoenix(staged = false): Stroke[] {
  const strokes: Stroke[] = [];
  const featherColors: ColorId[] = staged ? ['red', 'orange', 'gold'] : ['gold', 'orange', 'yellow'];
  const wingTips: StrokePoint[] = [];

  for (const side of [-1, 1]) {
    const shoulder: Pt = [side * 0.1, 0.28];
    for (let j = 0; j < 8; j += 1) {
      const feather = staged
        ? worldFeather(shoulder, side, 60 - j * 9, 2.18 + j * 0.105, 0.8, 26, 0.022)
        : worldFeather(shoulder, side, 84 - j * 7.7, 1.8 + j * 0.164, 0.24, 26, 0.022);
      strokes.push(
        lineStroke(feather, featherColors[j % 3], 'kiku', 0.022, {
          boost: 2,
          delay: j * 0.02,
          sweep: 0.4,
        }),
      );
      wingTips.push(feather[feather.length - 1]);
    }
    for (let j = 0; j < 5; j += 1) {
      strokes.push(
        lineStroke(
          worldFeather([side * 0.1, 0.24], side, (staged ? 46 : 72) - j * 8, 1.05 + j * 0.05, 0.16, 18, 0.016),
          j % 2 ? 'white' : 'yellow',
          'kiku',
          0.016,
          { boost: 1.8, delay: 0.08 + j * 0.03, sweep: 0.3 },
        ),
      );
    }
    strokes.push(
      lineStroke(quadPoints([0, 0.44], [side * 0.2, 0.16], [0, -0.22], 28, 0.024), 'gold', 'botan', 0.024, {
        boost: 1.6,
        delay: 0.05,
      }),
    );
  }
  strokes.push(...dotStrokes(wingTips, ['red', 'green', 'blue'], 'crackle', { boost: 2, delay: 0.45, sweep: 0.3 }));

  strokes.push(
    lineStroke(quadPoints([0, 0.5], [0, 0.12], [0, -0.26], 20, 0.02), 'orange', 'botan', 0.02, {
      boost: 1.4,
      delay: 0.05,
    }),
    lineStroke(circlePoints(0, 0.52, 0.075, 0, Math.PI * 2, 30, 0.02), 'white', 'botan', 0.02, {
      boost: 1.6,
      delay: 0.02,
    }),
  );

  const crest: [Pt, Pt, Pt][] = [
    [[0, 0.59], [-0.07, 0.66], [-0.11, 0.76]],
    [[0, 0.6], [0, 0.7], [0, 0.8]],
    [[0, 0.59], [0.07, 0.66], [0.11, 0.76]],
  ];
  for (const [a, b, c] of crest) {
    strokes.push(
      lineStroke(quadPoints(a, b, c, 12, 0.016), 'yellow', 'kiku', 0.016, {
        boost: 1.6,
        delay: 0.3,
        sweep: 0.15,
      }),
    );
  }

  const eyeColors: ColorId[] = ['red', 'blue', 'violet', 'green', 'yellow', 'orange', 'white'];
  for (let k = -3; k <= 3; k += 1) {
    const start: Pt = [k * 0.05, -0.2];
    const end: Pt = [k * 0.2, -1.25 + Math.abs(k) * 0.06];
    const wave = staged ? 0.38 : k % 2 === 0 ? 0.15 : -0.15;
    const c1: Pt = [k * 0.1 + wave, -0.5];
    const c2: Pt = [k * 0.22 - wave, -0.92];
    strokes.push(
      lineStroke(
        cubicPoints(start, c1, c2, end, 36, 0.02),
        k % 2 === 0 ? 'gold' : staged ? 'red' : 'orange',
        'willow',
        0.02,
        { boost: 2, delay: 0.3 + Math.abs(k) * 0.04, sweep: 0.6 },
      ),
      dotStroke(
        [
          point(end[0], end[1] - 0.03, 0.02),
          point(end[0] - 0.035, end[1] + 0.03, 0.014),
          point(end[0] + 0.035, end[1] + 0.03, 0.014),
        ],
        eyeColors[k + 3],
        'crackle',
        { boost: 2, delay: 0.95 + Math.abs(k) * 0.04 },
      ),
    );
  }

  return strokes;
}

function buildHeart(color: ColorId, kind: StarKind): Stroke[] {
  const outer: StrokePoint[] = [];
  const inner: StrokePoint[] = [];
  const count = 160;
  for (let i = 0; i <= count; i += 1) {
    const t = (i / count) * Math.PI * 2;
    const hx = 16 * Math.sin(t) ** 3;
    const hy =
      13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    outer.push(point((hx / 17) * 0.82, (hy / 17) * 0.82 + 0.2, 0.026));
    inner.push(point((hx / 17) * 0.42, (hy / 17) * 0.42 + 0.2, 0.015));
  }
  return [
    lineStroke(outer, color, kind, 0.026),
    lineStroke(inner, 'gold', 'crackle', 0.015),
  ];
}

function buildStar(color: ColorId, kind: StarKind): Stroke[] {
  const points: StrokePoint[] = [];
  const cx = 0;
  const cy = 0.12;
  const outer = 0.8;
  const inner = 0.34;
  for (let i = 0; i <= 10; i += 1) {
    const angle = -Math.PI / 2 + (i / 10) * Math.PI * 2;
    const radius = i % 2 === 0 ? outer : inner;
    points.push(point(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius, 0.024));
  }
  const core = [
    point(cx, cy + 0.34, 0.012),
    point(cx, cy - 0.3, 0.012),
    point(cx - 0.22, cy, 0.012),
    point(cx + 0.22, cy, 0.012),
  ];
  return [
    lineStroke(points, color, kind, 0.024),
    dotStroke(core, 'gold', 'crackle'),
  ];
}

function buildWreath(color: ColorId, kind: StarKind): Stroke[] {
  const points: StrokePoint[] = [];
  const count = 180;
  for (let i = 0; i <= count; i += 1) {
    const angle = (i / count) * Math.PI * 2;
    const radius = 0.62 + Math.sin(angle * 5) * 0.045;
    points.push(point(Math.cos(angle) * radius, 0.14 + Math.sin(angle) * radius, 0.03));
  }
  const berries: StrokePoint[] = [];
  for (let i = 0; i < 12; i += 1) {
    const angle = (i / 12) * Math.PI * 2 + Math.PI / 12;
    berries.push(point(Math.cos(angle) * 0.43, 0.14 + Math.sin(angle) * 0.43, 0.016));
  }
  return [
    lineStroke(points, color, kind, 0.03),
    dotStroke(berries, 'gold', 'crackle'),
  ];
}

function buildSmile(color: ColorId, kind: StarKind): Stroke[] {
  const face = circlePoints(0, 0.14, 0.64, 0, Math.PI * 2, 160, 0.025);
  const smile = circlePoints(0, 0.08, 0.36, Math.PI * 0.18, Math.PI * 0.82, 40, 0.021);
  const eyes = [point(-0.23, 0.34, 0.022), point(0.23, 0.34, 0.022)];
  return [
    lineStroke(face, color, kind, 0.025),
    lineStroke(smile, color, kind, 0.021),
    dotStroke(eyes, 'gold', 'crackle'),
  ];
}

function buildMoon(color: ColorId, kind: StarKind): Stroke[] {
  const outer: StrokePoint[] = [];
  const inner: StrokePoint[] = [];
  const steps = 80;
  for (let i = 0; i <= steps; i += 1) {
    const angle = Math.PI * 0.42 + (i / steps) * Math.PI * 1.16;
    outer.push(point(Math.cos(angle) * 0.72, 0.18 + Math.sin(angle) * 0.72, 0.025));
  }
  for (let i = steps; i >= 0; i -= 1) {
    const angle = Math.PI * 0.56 + (i / steps) * Math.PI * 1.02;
    inner.push(point(0.26 + Math.cos(angle) * 0.64, 0.2 + Math.sin(angle) * 0.64, 0.025));
  }
  const stars = [
    point(0.62, 0.88, 0.014),
    point(0.82, 0.5, 0.012),
    point(0.7, 0.12, 0.01),
  ];
  return [
    lineStroke([...outer, ...inner], color, kind, 0.025),
    dotStroke(stars, 'gold', 'crackle'),
  ];
}

function buildSparkle(color: ColorId, kind: StarKind): Stroke[] {
  const points: StrokePoint[] = [];
  const outer = 0.82;
  const inner = 0.1;
  for (let i = 0; i <= 8; i += 1) {
    const angle = -Math.PI / 2 + (i / 8) * Math.PI * 2;
    const radius = i % 2 === 0 ? outer : inner;
    points.push(point(Math.cos(angle) * radius, 0.15 + Math.sin(angle) * radius, 0.018));
  }
  const trail = [
    point(-0.52, -0.62, 0.012),
    point(-0.4, -0.5, 0.012),
    point(0.62, -0.72, 0.01),
  ];
  return [
    lineStroke(points, color, kind, 0.018),
    dotStroke(trail, 'gold', 'crackle'),
  ];
}

export function buildShapePreset(id: ShapeId, color: ColorId, kind: StarKind): Stroke[] {
  switch (id) {
    case 'heart':
      return buildHeart(color, kind);
    case 'star':
      return buildStar(color, kind);
    case 'wreath':
      return buildWreath(color, kind);
    case 'smile':
      return buildSmile(color, kind);
    case 'moon':
      return buildMoon(color, kind);
    case 'sparkle':
      return buildSparkle(color, kind);
    case 'tree':
      return buildTree();
    case 'heart-deluxe':
      return buildHeartDeluxe();
    case 'phoenix':
      return buildPhoenix();
    default:
      return [];
  }
}

function fontFor(font: TextFont): TextFontOption {
  return TEXT_FONTS.find((item) => item.id === font) ?? TEXT_FONTS[0];
}

function textFont(ctx: CanvasRenderingContext2D, size: number, font: TextFont): void {
  const option = fontFor(font);
  ctx.font = `${option.weight} ${size}px ${option.family}`;
}

function stampText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number): void {
  ctx.fillText(text, x, y);
  ctx.strokeText(text, x, y);
}

const ROW_MAX_LINE_WIDTH = 440;
export const TEXT_MAX_LINES = 3;
const ROW_LINE_HEIGHT = 1.14;

function splitTextLines(text: string): string[] {
  const paragraphs = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  let breaksLeft = TEXT_MAX_LINES - paragraphs.length;

  return paragraphs.flatMap((paragraph) => {
    const lines: string[] = [];
    let start = 0;
    const punctuation = /[，、。．！？；：…,.!?;:]+[”’」』）】》〉)\]"']*/gu;
    for (const match of paragraph.matchAll(punctuation)) {
      if (breaksLeft <= 0) break;
      const end = match.index + match[0].length;
      if (end === paragraph.length || !paragraph.slice(start, match.index).trim()) continue;
      // Keep numeric separators inside values such as 3.14, 1,000 and 12:30.
      const insideNumber = /^[.,:．，：]$/.test(match[0])
        && /\p{Nd}$/u.test(paragraph.slice(0, match.index))
        && /^\p{Nd}/u.test(paragraph.slice(end));
      if (insideNumber) continue;
      lines.push(paragraph.slice(start, end).trim());
      start = end;
      breaksLeft -= 1;
    }
    lines.push(paragraph.slice(start).trim());
    return lines;
  });
}

function splitRowLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  font: TextFont,
): string[] {
  textFont(ctx, 100, font);
  const content = text.trim();
  if (!content) return [text];
  const total = ctx.measureText(content).width;
  if (total <= ROW_MAX_LINE_WIDTH) return [content];

  const tokens = tokenizeRow(content);
  const lineCount = Math.min(
    TEXT_MAX_LINES,
    Math.max(2, Math.ceil(total / ROW_MAX_LINE_WIDTH)),
  );
  if (tokens.length <= lineCount) {
    return tokens.map((token) => token.trim()).filter(Boolean);
  }

  const widths = tokens.map((token) => ctx.measureText(token).width);
  const prefix = [0];
  for (let i = 0; i < widths.length; i += 1) prefix.push(prefix[i] + widths[i]);
  const lineWidth = (start: number, end: number): number => {
    if (end <= start) return 0;
    let from = start;
    let to = end;
    while (from < to && /^\s$/.test(tokens[from])) from += 1;
    while (to > from && /^\s$/.test(tokens[to - 1])) to -= 1;
    return prefix[to] - prefix[from];
  };

  let best: number[] | null = null;
  let bestMax = Infinity;
  const cuts: number[] = [];
  const search = (start: number, remaining: number, maxSoFar: number): void => {
    if (maxSoFar >= bestMax) return;
    if (remaining === 1) {
      const width = lineWidth(start, tokens.length);
      const maxWidth = Math.max(maxSoFar, width);
      if (maxWidth < bestMax) {
        bestMax = maxWidth;
        best = [...cuts];
      }
      return;
    }
    const limit = tokens.length - (remaining - 1);
    for (let end = start + 1; end <= limit; end += 1) {
      cuts.push(end);
      search(end, remaining - 1, Math.max(maxSoFar, lineWidth(start, end)));
      cuts.pop();
    }
  };
  search(0, lineCount, 0);

  const boundaries = [0, ...(best ?? []), tokens.length];
  const lines: string[] = [];
  for (let i = 0; i < boundaries.length - 1; i += 1) {
    const line = tokens.slice(boundaries[i], boundaries[i + 1]).join('').trim();
    if (line) lines.push(line);
  }
  return lines.length ? lines : [content];
}

function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  font: TextFont,
  layout: TextLayout | 'lines',
): void {
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#ffffff';
  ctx.lineJoin = 'round';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Countdown scripts already specify line breaks, including the signature.
  const paragraphs = layout === 'lines' ? text.split('\n').filter(Boolean) : splitTextLines(text);
  if (!paragraphs.length) return;

  if (layout === 'row' || layout === 'lines') {
    const lines = layout === 'lines' || paragraphs.length > 1 ? paragraphs : splitRowLines(ctx, paragraphs[0], font);
    textFont(ctx, 100, font);
    let maxWidth = 1;
    for (const line of lines) {
      maxWidth = Math.max(maxWidth, ctx.measureText(line).width);
    }
    const heightLimit = 820 / Math.max(1, lines.length * ROW_LINE_HEIGHT);
    const size = Math.max(40, Math.min(250, (560 / maxWidth) * 100, heightLimit));
    textFont(ctx, size, font);
    ctx.lineWidth = Math.max(3, size * 0.045);
    const step = size * ROW_LINE_HEIGHT;
    lines.forEach((line, index) => {
      const y = TEXT_H / 2 + (index - (lines.length - 1) / 2) * step;
      stampText(ctx, line, TEXT_W / 2, y);
    });
    return;
  }

  if (layout === 'column') {
    const columns = paragraphs.map((line) => splitGraphemes(line.replace(/\s+/g, '')));
    const longest = Math.max(1, ...columns.map((chars) => chars.length));
    const size = Math.max(
      48,
      Math.min(
        168,
        (740 / longest) * 0.92,
        780 / (longest * 1.08),
        560 / (columns.length * 1.18),
      ),
    );
    textFont(ctx, size, font);
    ctx.lineWidth = Math.max(3, size * 0.045);
    const gap = size * 1.18;
    const totalWidth = (columns.length - 1) * gap;
    columns.forEach((chars, index) => {
      const total = chars.length * size * 1.08;
      const top = TEXT_H / 2 - total / 2 + size * 0.54;
      const x = TEXT_W / 2 - totalWidth / 2 + index * gap;
      chars.forEach((char, i) => {
        stampText(ctx, char, x, top + i * size * 1.08);
      });
    });
    return;
  }

  const rows = paragraphs.map((line) => ({
    chars: splitGraphemes(line.replace(/\s+/g, '')),
  }));
  if (rows.length === 1) {
    const chars = rows[0].chars;
    const count = Math.max(1, chars.length);
    const size = count <= 4 ? 150 : count <= 7 ? 120 : 98;
    textFont(ctx, size, font);
    ctx.lineWidth = Math.max(3, size * 0.045);
    const cx = TEXT_W / 2;
    const cy = 820;
    const radius = 340;
    const total = count === 1 ? 0 : Math.min(2.0, count * 0.4);
    for (let i = 0; i < count; i += 1) {
      const angle = -Math.PI / 2 - total / 2 + (count === 1 ? 0 : (i / (count - 1)) * total);
      const x = cx + Math.cos(angle) * radius;
      const y = cy + Math.sin(angle) * radius;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle + Math.PI / 2);
      stampText(ctx, chars[i], 0, 0);
      ctx.restore();
    }
    return;
  }

  const longest = Math.max(1, ...rows.map((row) => row.chars.length));
  const size = Math.max(40, Math.min(150, 700 / (longest + 1.5)));
  textFont(ctx, size, font);
  ctx.lineWidth = Math.max(3, size * 0.045);
  const radius = 260;
  const arcs = rows.map((row) => {
    const count = Math.max(1, row.chars.length);
    const total = count === 1 ? 0 : Math.min(1.5, Math.max(0.7, count * 0.34));
    return { ...row, total, sag: radius * (1 - Math.cos(total / 2)) };
  });
  const sagMax = Math.max(0, ...arcs.map((arc) => arc.sag));
  const slot = size + sagMax + 20;
  const blockHeight = (arcs.length - 1) * slot + sagMax + size;
  const top = (TEXT_H - blockHeight) / 2 + size / 2;
  arcs.forEach((arc, row) => {
    const cy = top + row * slot + radius;
    arc.chars.forEach((char, index) => {
      const angle =
        -Math.PI / 2 -
        arc.total / 2 +
        (arc.chars.length === 1 ? 0 : (index / (arc.chars.length - 1)) * arc.total);
      const x = TEXT_W / 2 + Math.cos(angle) * radius;
      const y = cy + Math.sin(angle) * radius;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle + Math.PI / 2);
      stampText(ctx, char, 0, 0);
      ctx.restore();
    });
  });
}

function sampleDots(text: string, font: TextFont, layout: TextLayout | 'lines', limit: number, fillDotBudget: boolean): StrokePoint[] {
  const canvas = document.createElement('canvas');
  canvas.width = TEXT_W;
  canvas.height = TEXT_H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  ctx.clearRect(0, 0, TEXT_W, TEXT_H);
  drawText(ctx, text, font, layout);
  const data = ctx.getImageData(0, 0, TEXT_W, TEXT_H).data;

  const sampleGrid = (step: number): StrokePoint[] => {
    const points: StrokePoint[] = [];
    const half = step / 2;
    for (let y = half; y < TEXT_H; y += step) {
      for (let x = half; x < TEXT_W; x += step) {
        const index = (Math.floor(y) * TEXT_W + Math.floor(x)) * 4;
        const alpha = data[index + 3] ?? 0;
        if (alpha < 110) continue;
        const r = data[index] ?? 0;
        const g = data[index + 1] ?? 0;
        const b = data[index + 2] ?? 0;
        const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const saturation = max === 0 ? 0 : (max - min) / max;
        if (luminance < 80 && saturation < 0.35) continue;
        points.push(
          point(
            (x / TEXT_W) * 2 - 1,
            1.5 - (y / TEXT_H) * 3,
            0.009 + (alpha / 255) * 0.007,
          ),
        );
      }
    }
    return points;
  };

  let last: StrokePoint[] = [];
  for (const step of fillDotBudget ? [2, 3, 4, ...DOT_STEPS] : DOT_STEPS) {
    const points = sampleGrid(step);
    if (points.length === limit || (!fillDotBudget && points.length < limit)) return points;
    if (points.length < limit) {
      // Use the closest denser grid so slider steps add points without duplicating them.
      if (!last.length) last = sampleGrid(1);
      break;
    }
    last = points;
  }
  if (!fillDotBudget || last.length <= limit) return last;
  const spacing = last.length / limit;
  return Array.from({ length: limit }, (_, index) => last[Math.floor((index + 0.5) * spacing)]);
}

export function buildTextPreset(
  text: string,
  font: TextFont,
  layout: TextLayout | 'lines',
  color: ColorId,
  kind: StarKind,
  dotLimit = 1400,
  fillDotBudget = false,
): Stroke[] {
  const content = text.trim();
  if (!content) return [];
  const points = sampleDots(content, font, layout, dotLimit, fillDotBudget);
  if (!points.length) return [];
  return [dotStroke(points, color, kind)];
}

export function paintPreset(
  ctx: CanvasRenderingContext2D,
  strokes: Stroke[],
  width: number,
  height: number,
): void {
  const toX = (x: number) => ((x + 1) / 2) * width;
  const toY = (y: number) => ((1.5 - y) / 3) * height;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const stroke of strokes) {
    const color = COLOR_BY_ID[stroke.color]?.hex ?? '#ffb35c';
    if (!stroke.points.length) continue;

    if (stroke.mode === 'dots') {
      ctx.fillStyle = color;
      for (const p of stroke.points) {
        const radius = Math.max(0.5, (p.w / 2) * width);
        ctx.beginPath();
        ctx.arc(toX(p.x), toY(p.y), radius, 0, Math.PI * 2);
        ctx.fill();
      }
      continue;
    }

    ctx.strokeStyle = color;
    for (let i = 1; i < stroke.points.length; i += 1) {
      const prev = stroke.points[i - 1];
      const curr = stroke.points[i];
      const lineWidth = Math.max(0.8, ((prev.w + curr.w) * 0.5 * width) / 2);
      ctx.lineWidth = lineWidth;
      ctx.beginPath();
      ctx.moveTo(toX(prev.x), toY(prev.y));
      ctx.lineTo(toX(curr.x), toY(curr.y));
      ctx.stroke();
    }
  }
}
