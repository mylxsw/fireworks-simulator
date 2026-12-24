import { buildPhoenixPaths } from '../presets';
import { COLOR_BY_ID, type ColorId, type ShowBurst, type StarSpec } from './types';

const FRINGE: ColorId[] = ['red', 'pink', 'violet', 'blue', 'green', 'orange'];
const HOT_COLORS: Partial<Record<ColorId, [number, number, number]>> = {
  pink: [1, 0.12, 0.42],
  blue: [0.1, 0.31, 1],
  violet: [0.49, 0.14, 1],
};

export function buildPhoenixBurst(rng: () => number): ShowBurst {
  const paths = buildPhoenixPaths();
  const colors = new Set<ColorId>();
  const stars: StarSpec[] = [];
  for (const { part, color, points } of paths) {
    const wing = part === 'left-wing' || part === 'right-wing';
    const tail = part === 'tail';
    for (let i = 0; i < points.length; i += 2) {
      const p = points[i];
      const before = points[Math.max(0, i - 1)];
      const after = points[Math.min(points.length - 1, i + 1)];
      const dx = after.x - before.x;
      const dy = after.y - before.y;
      const progress = i / (points.length - 1);
      const stray = part !== 'body' && rng() < 0.19;
      const glint = rng() < (stray ? 0.3 : 0.09);
      const spread = stray ? 0.46 + progress * 0.24 : 0.026 + progress * 0.048;
      const delay = wing ? 0.57 + 0.23 * Math.abs(p.x)
        : tail ? 0.17 - 0.16 * p.y : 0.04 + 0.12 * Math.max(0, 1.85 - p.y);
      const seed = rng();
      const ink = stray && seed < 0.72 ? FRINGE[Math.floor(rng() * FRINGE.length)] : color;
      const streak = !stray && (seed < 0.29 || glint);
      const drift = (streak ? 0.68 + rng() * 1.22 : rng() * 0.3) / Math.max(0.001, Math.hypot(dx, dy));
      const along = (rng() - 0.5) * 1.6;
      const ignition = delay + rng() * 0.12;
      colors.add(ink);
      stars.push({
        x: p.x + dx * along + (rng() - 0.5) * spread,
        y: p.y + dy * along + (rng() - 0.5) * spread,
        vx: dx * drift,
        vy: dy * drift,
        color: ink,
        rgb: HOT_COLORS[ink] ?? COLOR_BY_ID[ink].rgb,
        kind: tail ? 'willow' : 'kiku',
        delay: ignition,
        life: 3.87 + rng() * 0.56 - ignition,
        size: glint ? 0.043 + rng() * 0.028 : 0.016 + rng() * 0.023,
        intensity: glint ? 9 + rng() * 5 : stray ? 2.4 + rng() * 2.7 : 4.2 + rng() * 4.6,
        trail: streak ? (tail ? 0.21 : 0.14) : 0.06,
        streak: streak ? 22 : 9,
        seed,
        flat: true,
        gravity: 0,
        phoenix: part,
      });
    }
  }
  return { stars, colors: [...colors], sourceCount: paths.length };
}
