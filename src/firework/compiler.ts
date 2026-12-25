import { solveInitialVelocity, TERMINAL_VY, textVelocity } from './physics';
import {
  BURST_TIME,
  COLOR_BY_ID,
  denseTextFactor,
  KIND_BY_ID,
  LIVE_BLESSING_ASCENT,
  LIVE_PLAYBACK_TAIL,
  MAX_LIVE_DOTS,
  MAX_STARS,
  MAX_STARS_BOOSTED,
  SHOW_DURATION,
  TARGET_STARS,
  TARGET_Y_OFFSET,
  WORLD_SCALE_X,
  WORLD_SCALE_Y,
  type ColorId,
  type FireworkSpec,
  type SatelliteSpec,
  type SatelliteStarSpec,
  type StarKind,
  type StarSpec,
  type Stroke,
  type StrokePoint,
} from './types';

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function segmentLength(a: StrokePoint, b: StrokePoint): number {
  return Math.hypot((b.x - a.x) * WORLD_SCALE_X, (b.y - a.y) * WORLD_SCALE_Y);
}

function strokeLength(points: StrokePoint[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += segmentLength(points[i - 1], points[i]);
  }
  return total;
}

function samplePolyline(points: StrokePoint[], count: number, rng: () => number): StrokePoint[] {
  if (!points.length || count <= 0) return [];
  if (points.length === 1 || strokeLength(points) < 1e-6) {
    const p = points[0];
    return Array.from({ length: count }, () => ({
      x: p.x + (rng() - 0.5) * 0.012,
      y: p.y + (rng() - 0.5) * 0.012,
      w: p.w,
    }));
  }

  const cumulative: number[] = [0];
  for (let i = 1; i < points.length; i += 1) {
    cumulative.push(cumulative[i - 1] + segmentLength(points[i - 1], points[i]));
  }
  const total = cumulative[cumulative.length - 1];
  const spacing = total / Math.max(1, count - 1);
  const jitter = Math.min(0.008, spacing * 0.3);
  const output: StrokePoint[] = [];
  let segment = 0;

  for (let i = 0; i < count; i += 1) {
    const target = count === 1 ? 0 : (total * i) / (count - 1);
    while (segment < cumulative.length - 2 && cumulative[segment + 1] < target) {
      segment += 1;
    }
    const a = points[segment];
    const b = points[Math.min(points.length - 1, segment + 1)];
    const span = Math.max(1e-6, cumulative[segment + 1] - cumulative[segment]);
    const t = Math.max(0, Math.min(1, (target - cumulative[segment]) / span));
    output.push({
      x: a.x + (b.x - a.x) * t + (rng() - 0.5) * jitter,
      y: a.y + (b.y - a.y) * t + (rng() - 0.5) * jitter,
      w: a.w + (b.w - a.w) * t,
    });
  }
  return output;
}

function kindSizeFactor(kind: StarKind): number {
  switch (kind) {
    case 'botan':
      return 1.0;
    case 'kiku':
      return 1.05;
    case 'crackle':
      return 0.92;
    case 'willow':
      return 0.9;
  }
}

function strokeWeight(stroke: Stroke): number {
  if (stroke.mode === 'dots') {
    return Math.max(0.03, stroke.points.length * 0.06);
  }
  return Math.max(0.02, strokeLength(stroke.points));
}

export function buildHalo(colors: ColorId[], rng: () => number): StarSpec[] {
  const stars: StarSpec[] = [];
  const count = 360;
  const kinds: StarKind[] = ['crackle', 'kiku', 'botan', 'willow'];

  for (let i = 0; i < count; i += 1) {
    const angle = rng() * Math.PI * 2;
    const speed = 1.35 + Math.pow(rng(), 0.8) * 3.1;
    const swirl = (rng() - 0.5) * 0.5;
    const kindId = kinds[Math.floor(rng() * kinds.length)];
    const kind = KIND_BY_ID[kindId];
    const colorId = colors[Math.floor(rng() * colors.length)];
    const color = COLOR_BY_ID[colorId];
    const core = rng() < 0.12;
    stars.push({
      x: 0,
      y: TARGET_Y_OFFSET,
      vx: Math.cos(angle) * speed - Math.sin(angle) * swirl,
      vy: Math.sin(angle) * speed * 0.92 + Math.cos(angle) * swirl,
      kind: kindId,
      color: colorId,
      rgb: color.rgb,
      size: kind.size * (core ? 1.3 : 0.68 + rng() * 0.4),
      life: kind.life * (0.8 + rng() * 0.35),
      intensity: kind.intensity * (core ? 1.2 : 0.45 + rng() * 0.34),
      trail: kind.trail * (0.8 + rng() * 0.6),
      delay: 0,
      seed: rng(),
      hold: false,
      gravity: 0.42,
    });
  }
  return stars;
}

export function buildLiveCrown(
  primaryColor: ColorId,
  x: number,
  y: number,
  rng: () => number,
  scale = 1,
  kind: StarKind = 'willow',
): StarSpec[] {
  const count = 34 + Math.floor(rng() * 10);
  const phase = rng() * Math.PI * 2;
  const stars: StarSpec[] = [];
  for (let i = 0; i < count; i++) {
    const angle = phase + i * 2.39996;
    const speed = (5.2 + rng() * 2.6) * scale;
    const color = i % 3 === 0 ? 'gold' : primaryColor;
    stars.push({
      x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
      kind, color, rgb: COLOR_BY_ID[color].rgb,
      size: (0.034 + rng() * 0.018) * (0.6 + 0.4 * scale),
      life: (0.68 + rng() * 0.78) * (0.8 + 0.2 * scale),
      intensity: (1.5 + rng() * 1.6) * (0.7 + 0.3 * scale),
      trail: kind === 'kiku' ? 0.078 : 0.056, delay: 0,
      seed: rng(), hold: false, gravity: kind === 'willow' ? 0.19 : 0.11,
    });
  }
  return stars;
}

export function buildSatellite(
  delay: number,
  x: number,
  y: number,
  flare: number,
  palette: ColorId[],
  rng: () => number,
): SatelliteSpec {
  const stars: SatelliteStarSpec[] = [];
  const kinds: StarKind[] = ['crackle', 'kiku', 'botan'];
  const count = 168;

  for (let i = 0; i < count; i += 1) {
    const angle = rng() * Math.PI * 2;
    const speed = 1.3 + Math.pow(rng(), 0.7) * 1.9;
    const swirl = (rng() - 0.5) * 0.66;
    const kindId = kinds[Math.floor(rng() * kinds.length)];
    const kind = KIND_BY_ID[kindId];
    const colorId = palette[Math.floor(rng() * palette.length)];
    const core = i < 18;
    stars.push({
      vx: Math.cos(angle) * speed - Math.sin(angle) * swirl,
      vy: Math.sin(angle) * speed * 0.9 + Math.cos(angle) * swirl,
      kind: kindId,
      rgb: COLOR_BY_ID[colorId].rgb,
      size: kind.size * (core ? 1.5 : 0.68 + rng() * 0.5),
      life: kind.life * (0.78 + rng() * 0.34),
      intensity: kind.intensity * (core ? 1.9 : 0.9 + rng() * 0.5),
      trail: kind.trail * (0.9 + rng() * 0.55),
      seed: rng(),
    });
  }

  return { delay, x, y, flare, stars };
}

export interface ShapeStars {
  stars: StarSpec[];
  /** Ink colors ranked by how much of the shape they cover. */
  colors: ColorId[];
  sourceCount: number;
}

/**
 * Turn strokes into stars that reach their target TARGET_TIME after the burst.
 * Stars leave from the origin, so callers that burst elsewhere re-base `x`/`y`
 * to their own centre and keep the relative velocity.
 */
export function buildShapeStars(
  strokes: Stroke[],
  rng: () => number,
  live: boolean,
): ShapeStars {
  const burstY = TARGET_Y_OFFSET + 0.45;
  const usable = strokes.filter((stroke) => stroke.points.length > 0);
  if (!usable.length) {
    throw new Error('empty-painting');
  }

  const DOTS_TARGET = 1500;
  const weights = usable.map(strokeWeight);
  const boosts = usable.map((stroke) => Math.min(2, Math.max(1, stroke.boost ?? 1)));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  let counts = usable.map((stroke, index) => {
    if (live && stroke.mode === 'dots') return stroke.points.length;
    const minimum = stroke.mode === 'dots' ? 14 : 4;
    const target = stroke.mode === 'dots' ? DOTS_TARGET : TARGET_STARS;
    return Math.max(
      minimum,
      Math.round((target * weights[index] * boosts[index]) / Math.max(totalWeight, 1e-5)),
    );
  });

  let total = counts.reduce((sum, count) => sum + count, 0);
  const cap = live ? MAX_LIVE_DOTS : boosts.some((boost) => boost > 1) ? MAX_STARS_BOOSTED : MAX_STARS;
  if (total > cap) {
    const scale = cap / total;
    counts = counts.map((count, index) => {
      const minimum = usable[index].mode === 'dots' ? 8 : 2;
      return Math.max(minimum, Math.floor(count * scale));
    });
    total = counts.reduce((sum, count) => sum + count, 0);
  }

  const colorWeights = new Map<ColorId, number>();
  for (let i = 0; i < usable.length; i += 1) {
    const color = usable[i].color;
    colorWeights.set(color, (colorWeights.get(color) ?? 0) + weights[i]);
  }
  const rankedColors = [...colorWeights.entries()].sort((a, b) => b[1] - a[1]);
  const groupRank = new Map<ColorId, number>();
  rankedColors.forEach(([color], rank) => groupRank.set(color, rank));

  const styleFor = (
    color: ColorId,
  ): { delay: number; size: number; intensity: number; trail: number } => {
    const rank = groupRank.get(color) ?? 0;
    if (rank === 0) return { delay: 0, size: 1, intensity: 1, trail: 1 };
    if (rank === 1) {
      return { delay: rankedColors.length === 2 ? 0.1 : 0.08, size: 1.16, intensity: 1.06, trail: 1.18 };
    }
    return { delay: 0.16, size: 0.9, intensity: 0.88, trail: 0.82 };
  };

  const stars: StarSpec[] = [];
  for (let s = 0; s < usable.length; s += 1) {
    const stroke = usable[s];
    const sampleCount = counts[s];
    const kind = KIND_BY_ID[stroke.kind];
    const color = COLOR_BY_ID[stroke.color];
    const style = styleFor(stroke.color);

    const sweep = Math.max(0, stroke.sweep ?? 0);
    const lead = Math.max(0, stroke.delay ?? 0) + style.delay;

    if (stroke.mode === 'dots') {
      // Live text is sampled at its final spacing. Never stack stars on one glyph point.
      const ratio = sampleCount / stroke.points.length;
      const dotScale = Math.min(2.5, Math.max(0.5, Number(stroke.dotScale) || 1));
      const perDot = live ? Math.min(1, ratio) : ratio;
      const lastDot = Math.max(1, stroke.points.length - 1);
      let budget = rng() * 0.999;
      for (let p = 0; p < stroke.points.length; p += 1) {
        const point = stroke.points[p];
        budget += perDot;
        while (budget >= 1) {
          budget -= 1;
          // Break up the raster grid while preserving the narrow strokes.
          const jitter = live ? 0.0085 * Math.min(1, Math.sqrt(1440 / sampleCount)) : 0.0026 + point.w * 0.18;
          const tx = (point.x + (rng() - 0.5) * jitter * 2) * WORLD_SCALE_X;
          const ty =
            (point.y + (rng() - 0.5) * jitter * 2) * WORLD_SCALE_Y + TARGET_Y_OFFSET;
          // Compensate each grain's descent so the strokes resolve together.
          const textFall = live ? -0.54 - rng() ** 2 * 0.72 : undefined;
          const velocity = live ? textVelocity(tx, ty - burstY, textFall) : solveInitialVelocity(tx, ty);
          const hero = rng() < 0.065;
          const sizeScale = live ? (hero ? 1.46 : 0.83 + rng() * 0.37) : hero ? 1.9 : 0.66 + rng() * 0.5;
          stars.push({
            x: tx,
            y: ty,
            vx: velocity.x + (rng() - 0.5) * 0.06,
            vy: velocity.y + (rng() - 0.5) * 0.06,
            kind: stroke.kind,
            color: stroke.color,
            rgb: color.rgb,
            size: kind.size * kindSizeFactor(stroke.kind) * sizeScale * style.size * dotScale,
            life: kind.life * (live ? 0.72 + rng() * 0.43 : 0.86 + rng() * 0.2),
            intensity: kind.intensity * (hero ? 1.7 : 0.9 + rng() * 0.36) * style.intensity,
            textFall,
            trail: live ? 0.042 + rng() ** 2 * 0.19 : kind.trail * (0.8 + rng() * 0.35) * style.trail,
            delay: lead + sweep * (p / lastDot),
            seed: rng(),
            hold: true,
          });
        }
      }
      continue;
    }

    const samples = samplePolyline(stroke.points, sampleCount, rng);
    const meanSpacing = strokeLength(stroke.points) / Math.max(1, sampleCount - 1);
    const lastSample = Math.max(1, samples.length - 1);

    for (let i = 0; i < samples.length; i += 1) {
      const sample = samples[i];
      const prev = samples[Math.max(0, i - 1)];
      const next = samples[Math.min(samples.length - 1, i + 1)];
      const tangentX = next.x - prev.x;
      const tangentY = next.y - prev.y;
      const tangentLen = Math.hypot(tangentX, tangentY);
      const lateral = ((rng() - 0.5) * sample.w * 0.72) / (tangentLen > 1e-5 ? 1 : 2);
      const along = (rng() - 0.5) * meanSpacing * 0.85;
      const offsetX = tangentLen > 1e-5
        ? (-tangentY / tangentLen) * lateral + (tangentX / tangentLen) * along
        : 0;
      const offsetY = tangentLen > 1e-5
        ? (tangentX / tangentLen) * lateral + (tangentY / tangentLen) * along
        : lateral * 0.5;

      const dust = rng() < 0.32;
      const hero = !dust && rng() < 0.055;
      const stray = dust && rng() < 0.16;
      const spread = stray ? 0.02 : 0.0035;
      const tx = (sample.x + offsetX + (rng() - 0.5) * spread) * WORLD_SCALE_X;
      const ty =
        (sample.y + offsetY + (rng() - 0.5) * spread) * WORLD_SCALE_Y + TARGET_Y_OFFSET;
      const velocity = solveInitialVelocity(tx, ty);

      const widthFactor = Math.max(0.78, Math.min(1.5, 0.72 + sample.w * 18));
      const sizeScale = hero
        ? 2.0
        : dust
          ? 0.26 + rng() * 0.26
          : 0.52 + Math.pow(rng(), 1.4) * 0.84;
      const intensityScale = hero ? 1.7 : dust ? 0.2 + rng() * 0.26 : 0.78 + rng() * 0.4;
      const size = kind.size * kindSizeFactor(stroke.kind) * widthFactor * sizeScale * style.size;

      stars.push({
        x: tx,
        y: ty,
        vx: velocity.x + (rng() - 0.5) * 0.08,
        vy: velocity.y + (rng() - 0.5) * 0.08,
        kind: stroke.kind,
        color: stroke.color,
        rgb: color.rgb,
        size,
        life: kind.life * (dust ? 0.68 + rng() * 0.25 : 0.9 + rng() * 0.18),
        intensity: kind.intensity * intensityScale * style.intensity,
        trail: kind.trail * (dust ? 0.55 : 0.86 + rng() * 0.3) * style.trail,
        delay: lead + sweep * (i / lastSample),
        seed: rng(),
        hold: true,
      });
    }
  }

  return { stars, colors: rankedColors.map(([color]) => color), sourceCount: usable.length };
}

export function liveTextBudget(text: string, density: number): number {
  const length = Array.from(text).length;
  const base = Math.min(240 + length * 100, 720 + Math.max(0, length - 6) * 40);
  return Math.min(MAX_LIVE_DOTS, Math.round(base * density));
}

export function compileFirework(
  strokes: Stroke[],
  seed = (Math.random() * 0xffffffff) >>> 0,
  mode: 'drawing' | 'live' = 'drawing',
): FireworkSpec {
  const rng = mulberry32(seed);
  const { stars, colors, sourceCount } = buildShapeStars(strokes, rng, mode === 'live');
  const primaryColor = colors[0] ?? 'gold';

  if (mode === 'live') {
    // A single shell sheds a sparse gold crown. All embers leave the same point.
    stars.push(...buildLiveCrown(primaryColor, 0, TARGET_Y_OFFSET + 0.45, rng));
    return {
      burstY: TARGET_Y_OFFSET + 0.45, stars, satellites: [], seed, burstTime: LIVE_BLESSING_ASCENT, coastTime: 0.12,
      duration: LIVE_BLESSING_ASCENT + 3.5 + LIVE_PLAYBACK_TAIL, sourceCount, colorCount: colors.length,
    };
  }

  const accent = colors[1] ?? 'gold';
  const accentFar = colors[2] ?? 'white';
  const satellites: SatelliteSpec[] = [
    buildSatellite(0.34, -2.65, 1.2, 1.35, ['white', 'gold', 'white'], rng),
    buildSatellite(0.64, 2.65, 1.0, 1.45, [primaryColor, accent, 'white'], rng),
    buildSatellite(1.0, 0.45, -1.45, 1.2, ['gold', primaryColor, accentFar], rng),
  ];

  const haloColors: ColorId[] = ['gold', 'white', primaryColor];
  if (colors[1]) haloColors.push(colors[1]);
  if (colors[2]) haloColors.push(colors[2]);
  haloColors.push(primaryColor);
  stars.push(...buildHalo(haloColors, rng));

  return {
    stars,
    satellites,
    seed,
    burstTime: BURST_TIME,
    duration: SHOW_DURATION,
    sourceCount,
    colorCount: colors.length,
  };
}

// Keep a separate launch point for each inscription, on one shared show clock.
export interface BlessingTiming {
  bursts: number[];
  offsets: number[];
  pageOffsets?: number[][];
  seconds: number;
  scale: number;
  petals: boolean;
  finale: boolean;
}

function bloom(x: number, y: number, delay: number, radius: number, gold: boolean, seed: number): StarSpec[] {
  const random = mulberry32(seed);
  const colors: ColorId[] = ['pink', 'blue', 'violet', 'green', 'red', 'yellow'];
  const stars: StarSpec[] = [];
  const count = gold ? 120 : 96;
  // Short incandescent fragments fill the depth of the initial break.
  if (!gold) {
    for (let i = 0; i < count; i++) {
      const depth = random() * 2 - 1;
      const speed = radius * (4 + random() * 5);
      const planar = speed * Math.sqrt(1 - depth * depth);
      const angle = random() * 2 * Math.PI;
      stars.push({
        x, y, vx: Math.cos(angle) * planar, vy: Math.sin(angle) * planar + 0.8, vz: speed * depth,
        kind: 'kiku', color: 'gold', rgb: [1, 0.67, 0.29], size: 0.03 + random() * 0.017,
        life: 0.53 + random() * 0.48, intensity: 5.4, trail: 0.14 + random() * 0.2,
        delay: delay + random() * 0.04, seed: random(), hold: false, gravity: 0.29, streak: 22,
      });
    }
  }
  for (let i = 0; i < count; i++) {
    const angle = (i + (gold ? 0 : (random() - 0.5) * 0.85)) / count * Math.PI * 2;
    const lobe = 0.84 + 0.16 * Math.cos(12 * angle);
    const speed = radius * (gold ? 6.7 + random() * 3.4 : 8.9 * lobe * (0.83 + random() * 0.34));
    const color = gold ? 'gold' : colors[(Math.round(i * 12 / count) + 2) % colors.length];
    stars.push({
      x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed + (gold ? 2 : 0.5),
      kind: gold ? 'willow' : 'kiku', color, rgb: COLOR_BY_ID[color].rgb,
      size: gold ? 0.048 : 0.026 + random() * 0.018, life: (gold ? 2.42 : 1.18) + random() * 0.54,
      intensity: gold ? 3.8 : 3.6, trail: gold ? 0.47 : 0.09 + random() * 0.21,
      delay: delay + (gold ? 0 : 0.26) + random() * 0.065, seed: random(), hold: false,
      gravity: gold ? 0.39 : 0.12 + random() * 0.12, streak: gold ? 40 : 10, flat: !gold,
    });
  }
  return stars;
}

export interface BurstPlacement {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  life?: number;
  color?: ColorId;
}

export function combineLiveShows(parts: (FireworkSpec | FireworkSpec[])[], aspect: number, timing?: BlessingTiming,
  placement?: BurstPlacement): FireworkSpec {
  if (!parts.length) throw new Error('empty-show');
  const first = Array.isArray(parts[0]) ? parts[0][0] : parts[0];
  if (!timing) return first; // Idle warm-up.
  const { offsets, pageOffsets, bursts, petals, finale } = timing;
  const solo = parts.length === 1;
  const sweep = Math.min(1, aspect / 0.56);
  const radius = placement?.radius ?? [0, 0.72, 1, 1.25][timing.scale] * (solo ? 1 : 0.76);
  const burstTime = bursts[0];
  const centers = parts.map((_, i) => ({
    x: placement?.x ?? (solo ? 0 : (i % 2 ? 1 : -1) * (aspect < 0.9 ? 0.46 * sweep : 2.8)),
    y: placement?.y ?? (solo ? 1.15 : i % 2 ? -0.9 : 2.85),
    delay: bursts[i] - burstTime, color: 'white' as ColorId,
  }));
  const satellites: SatelliteSpec[] = [];
  const stars: StarSpec[] = [];
  parts.forEach((member, i) => {
    const center = centers[i];
    const { x, y } = center;
    const frames = (Array.isArray(member) ? member : [member]).map(part => {
      const dots = part.stars.filter(star => star.hold);
      const xs = dots.map(dot => dot.x);
      const ys = dots.map(dot => dot.y);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
      const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      const halfWidth = Math.max(0.1, Math.max(...xs) - cx);
      const halfHeight = Math.max(0.1, Math.max(...ys) - cy);
      const dense = denseTextFactor(dots.length);
      const fit = placement ? Math.min(placement.width / (2 * halfWidth), placement.height / (2 * halfHeight))
        : Math.min(solo ? 1.1 : 0.88, (solo ? 3.45 : 2.72) * sweep / halfWidth,
          (solo ? 2 + 0.42 * dense : 1.4) / halfHeight);
      // Small inscriptions and long captions need less spread to stay legible.
      const spread = Math.min(1, fit, 2.5 / (placement?.life ?? 2.5));
      return { part, dots, cx, cy, halfWidth, dense, fit, spread };
    });
    const inks: ColorId[] = ['blue', 'violet', 'pink', 'red', 'orange'];
    const pages = pageOffsets?.[i];
    const stages = pages?.length ? pages : offsets;
    stages.forEach((offset, stage) => {
      const { part, dots, cx, cy, halfWidth, dense, fit, spread } = frames[pages?.length ? stage : 0];
      const delay = center.delay + offset;
      const silver = stages.length >= 3 && stage === 0;
      const last = stage === stages.length - 1;
      const gold = last && finale;
      const tint = placement?.color ?? (silver ? 'white' : gold ? 'gold' : 'pink');
      if (stage === 0) center.color = tint;
      else satellites.push({ x, y, delay, flare: 1.1, stars: [], color: tint });
      for (const dot of dots) {
        const ink = inks[Math.min(4, Math.floor((dot.x - cx) / halfWidth * 2.49 + 2.5))];
        const textFall = TERMINAL_VY + ((dot.textFall ?? TERMINAL_VY) - TERMINAL_VY) * spread;
        const v = textVelocity((dot.x - cx) * fit, (dot.y - cy) * fit, textFall);
        stars.push({ ...dot, x, y, textFall, trail: dot.trail * Math.max(0.55, spread) * (1 - 0.24 * dense),
          vx: v.x, vy: v.y, delay: delay + dot.delay * 0.45,
          rgb: placement?.color ? COLOR_BY_ID[placement.color].rgb : silver ? [0.68, 0.82, 1] : gold ? [1, 0.81, 0.46] : COLOR_BY_ID[ink].rgb,
          size: dot.size * Math.max(0.62, Math.min(1.25, fit)) * (silver ? 0.84 : 1),
          life: placement?.life ? placement.life * (.89 + dot.seed * .11) : (last ? 1.99 : 1.74) + dot.seed * 0.95 });
      }
      if (!silver && petals && (!last || stages.length === 1 || !finale)) {
        stars.push(...bloom(x, y, delay, radius, false, part.seed));
      }
      if (gold) stars.push(...bloom(x, y, delay, radius, true, part.seed));
      if (!gold && (silver || !petals)) {
        stars.push(...buildLiveCrown(tint, x, y, mulberry32(part.seed + stage), radius)
          .map(star => ({ ...star, delay, rgb: COLOR_BY_ID[tint].rgb })));
      }
    });
  });
  return { ...first, centers, stars, satellites, burstTime, blessing: true, liveFx: true, coastTime: 0.12,
    duration: timing.seconds + LIVE_PLAYBACK_TAIL, sourceCount: parts.length, colorCount: parts.length };
}
