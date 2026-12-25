import { COLOR_BY_ID, type ColorId, type ShowBurst, type StarSpec, type Stroke } from './types';

type Point = [x: number, y: number];
type Frame = NonNullable<StarSpec['path']>[number];
type Light = { point: Point; color: ColorId; intensity: number };

const TOWER_X = -0.17;
const TOWER_TOP = 4.23;
const TOWER_BASE = -5;
const END = 10.55;
const TAU = 2 * Math.PI;

function oval(x: number, y: number, rx: number, ry: number, points = 24): Point[] {
  return Array.from({ length: points }, (_, i) => {
    const angle = i * TAU / points;
    return [x + Math.cos(angle) * rx, y + Math.sin(angle) * ry];
  });
}

function panel(outline: Point[], color: ColorId, spacing = 0.091, intensity = 2.65): Light[] {
  const lights: Light[] = [];
  for (const [i, [x, y]] of outline.entries()) {
    const [nx, ny] = outline[(i + 1) % outline.length];
    const count = Math.max(1, Math.round(Math.hypot(nx - x, ny - y) / spacing));
    for (let j = 0; j < count; j++) {
      lights.push({ point: [x + (nx - x) * j / count, y + (ny - y) * j / count], color, intensity });
    }
  }
  const low = Math.min(...outline.map(([, y]) => y));
  const high = Math.max(...outline.map(([, y]) => y));
  for (let y = low + spacing; y < high; y += spacing) {
    const intersections = [];
    for (const [i, [x, edgeY]] of outline.entries()) {
      const [nextX, nextY] = outline[(i + 1) % outline.length];
      if ((edgeY > y) === (nextY > y)) continue;
      intersections.push(x + (nextX - x) * (y - edgeY) / (nextY - edgeY));
    }
    intersections.sort((a, b) => a - b);
    for (let i = 0; i + 1 < intersections.length; i += 2) {
      for (let x = intersections[i] + spacing; x < intersections[i + 1] - spacing * 0.5; x += spacing) {
        lights.push({ point: [x, y], color, intensity: intensity * 0.72 });
      }
    }
  }
  return lights;
}

const santa = [
  ...panel([[-0.82, -0.8], [-0.2, -0.85], [-0.25, -1.58], [-0.74, -1.65]], 'red'),
  ...panel([[0.05, -0.85], [0.66, -0.8], [0.61, -1.58], [0.14, -1.62]], 'red'),
  ...panel(oval(-0.58, -1.66, 0.32, 0.19), 'blue', 0.10, 1.4),
  ...panel(oval(0.42, -1.65, 0.32, 0.19), 'blue', 0.10, 1.4),
  ...panel([[-0.58, 0.87], [0.53, 0.82], [0.88, 0.20], [0.96, -0.71], [0.47, -0.86],
    [-0.72, -0.84], [-1.02, -0.65], [-0.91, 0.24]], 'red', 0.083),
  ...panel([[-1.01, -0.66], [-0.56, -0.76], [0.49, -0.75], [0.93, -0.64], [0.95, -0.83],
    [0.47, -0.96], [-0.66, -0.95], [-1.02, -0.85]], 'silver', 0.088, 2.9),
  ...panel([[-0.93, -0.28], [0.87, -0.26], [0.90, -0.44], [-0.95, -0.46]], 'blue', 0.12, 0.85),
  ...panel([[-0.16, -0.21], [0.19, -0.21], [0.19, -0.5], [-0.16, -0.5]], 'gold', 0.09, 2.7),
  ...panel(oval(-0.92, -0.05, 0.21, 0.47), 'red', 0.095),
  ...panel(oval(-0.94, -0.48, 0.20, 0.14), 'silver'),
  ...panel(oval(-0.95, -0.64, 0.17, 0.17), 'red'),
  ...panel(oval(0.04, 1.37, 0.50, 0.44), 'orange', 0.092, 1.8),
  ...panel([[-0.47, 1.40], [-0.26, 1.11], [0.03, 1.17], [0.3, 1.12], [0.54, 1.4],
    [0.51, 0.98], [0.34, 0.74], [0.08, 0.64], [-0.24, 0.73], [-0.46, 0.99]], 'silver', 0.075, 2.7),
  ...panel(oval(0.03, 1.28, 0.25, 0.071), 'silver', 0.067, 2.7),
  ...panel(oval(-0.16, 1.48, 0.039, 0.039, 4), 'blue', 0.08, 1.6),
  ...panel(oval(0.23, 1.49, 0.039, 0.039, 4), 'blue', 0.08, 1.6),
];

// Draw the reaching arm along its own axis so it can rotate without stretching.
const arm = [
  ...panel([[0, -0.20], [0.28, -0.25], [0.93, -0.20], [0.95, 0.19], [0.30, 0.23], [0, 0.18]], 'red'),
  ...panel([[0.81, -0.22], [1.01, -0.22], [1.02, 0.21], [0.81, 0.21]], 'silver'),
  ...panel(oval(1.13, 0, 0.21, 0.17), 'red'),
];

const hat = [
  ...panel([[-0.70, 0.09], [-0.55, 0.42], [-0.33, 0.63], [-0.05, 0.72], [0.22, 0.70], [0.47, 0.54],
    [0.69, 0.26], [0.87, 0.18], [0.67, 0.04], [0.45, 0.18], [0.50, 0.02]], 'red', 0.076, 2.85),
  ...panel([[-0.77, 0.04], [0.55, 0.04], [0.58, -0.17], [-0.76, -0.19]], 'silver', 0.075, 3.1),
  ...panel(oval(0.90, 0.16, 0.13, 0.13), 'silver', 0.074, 3.1),
];

const letters: Record<string, number[]> = {
  A: [14, 17, 17, 31, 17, 17, 17], C: [14, 17, 16, 16, 16, 17, 14], E: [31, 16, 16, 30, 16, 16, 31],
  H: [17, 17, 17, 31, 17, 17, 17], I: [14, 4, 4, 4, 4, 4, 14], M: [17, 27, 21, 21, 17, 17, 17],
  R: [30, 17, 17, 30, 20, 18, 17], S: [15, 16, 16, 14, 1, 1, 30],
  T: [31, 4, 4, 4, 4, 4, 4], Y: [17, 17, 10, 4, 4, 4, 4],
};

export function buildChristmasLights(rng: () => number): ShowBurst {
  const stars: StarSpec[] = [];
  const light = ({ point: [x, y], color, intensity }: Light, cues: Frame[], delay = 0, size = 0.033) => {
    stars.push({
      x, y, vx: 0, vy: 0, color, rgb: color === 'red' ? [1, 0.055, 0.12] : COLOR_BY_ID[color].rgb,
      kind: 'botan', flat: true, size: size * 1.13, intensity: intensity * 2,
      trail: 0, delay, life: END - delay, seed: rng(), path: cues,
    });
  };

  // A stepped tower, with brighter outer edges and a warm dot pattern inside.
  const tiers: [top: number, halfWidth: number][] = [
    [-4.46, 0.76], [-3.1, 0.66], [-1.66, 0.61], [-0.9, 0.52], [-0.12, 0.44], [0.64, 0.36], [1.35, 0.30],
    [1.92, 0.25], [2.45, 0.19], [2.9, 0.13], [3.42, 0.08], [TOWER_TOP, 0.025],
  ];
  for (let y = TOWER_BASE; y <= TOWER_TOP; y += 0.125) {
    const width = tiers.find(([top]) => y <= top)![1];
    const cols = Math.max(1, Math.ceil(width * 9));
    for (let i = -cols; i <= cols; i++) {
      const edge = Math.abs(i) === cols;
      if (!edge && rng() < 0.32) continue;
      const x = TOWER_X + i / cols * width;
      light({ point: [x, y], color: edge ? 'gold' : 'orange', intensity: edge ? 1.65 : 0.70 },
        [{ at: 0, x, y }], (y - TOWER_BASE) * 0.11, 0.027);
    }
  }

  const bow = (x: number, y: number, lift: number) => [x + lift * (0.18 + 0.13 * y), y + lift * 2.27] as Point;
  const bodyFrame = (point: Point, at: number, lift: number): Frame => {
    const [x, y] = bow(...point, lift);
    return { at, x: x - 2.27, y: y + 0.19 };
  };
  const armPoint = ([x, y]: Point, angle: number): Point => [
    0.61 + x * Math.cos(angle) - y * Math.sin(angle),
    0.68 + x * Math.sin(angle) + y * Math.cos(angle),
  ];
  const scatter = ({ x, y }: Frame): Frame => ({
    at: 0, x: x + (rng() - 0.5) * 1.45, y: y - 0.24 + (rng() - 0.5) * 1.25,
  });
  for (const part of santa) {
    const rest = bodyFrame(part.point, 1.16, 0);
    const reach = bodyFrame(part.point, 4.64, 1);
    light(part, [scatter(rest), rest, { ...rest, at: 2.9 }, reach,
      { ...reach, at: 5.75 }, { ...rest, at: 7.30 }]);
  }
  for (const part of arm) {
    const rest = bodyFrame(armPoint(part.point, -1.0), 1.16, 0);
    const grip = bodyFrame(armPoint(part.point, 1.89), 3.04, 0.12);
    const reach = bodyFrame(armPoint(part.point, 1.13), 4.64, 1);
    const wave = bodyFrame(armPoint(part.point, 0.7), 7.48, 0);
    light(part, [scatter(rest), rest, { ...rest, at: 2.18 }, grip,
      reach, { ...reach, at: 5.65 }, wave, { ...wave, at: 8.1, y: wave.y - 0.16 }]);
  }
  for (const part of hat) {
    const [x, y] = part.point;
    const worn = { at: 1.16, x: -2.23 + x * 0.73, y: 1.93 + y * 0.73 };
    const lifted = { at: 4.60, x: -0.66 + x * 0.94, y: 4.31 + y * 0.94 };
    const seated = { at: 5.75, x: TOWER_X + x, y: TOWER_TOP + 0.05 + y - x * 0.16 };
    light(part, [scatter(worn), worn, { ...worn, at: 2.9 }, lifted, seated]);
  }

  for (const [line, text] of ['MERRY', 'CHRISTMAS'].entries()) {
    const unit = 0.058;
    for (const [index, letter] of [...text].entries()) {
      for (const [row, bits] of letters[letter].entries()) {
        for (let col = 0; col < 5; col++) {
          if (!(bits & (16 >> col))) continue;
          const x = 2.08 + (index * 6 + col - (text.length * 6 - 2) / 2) * unit;
          const y = 1.81 - row * unit - line * 0.57;
          const pos = { at: 0.56, x, y };
          light({ point: [x, y], color: 'gold', intensity: 2.6 }, [scatter(pos), pos],
            5.15 + line * 0.25 + index * 0.065 + rng() * 0.22, 0.032);
        }
      }
    }
  }

  for (let jet = -4; jet <= 4; jet++) {
    for (let i = 0; i < 25; i++) {
      const angle = Math.PI * (0.28 + rng() * 0.44) - jet * 0.045;
      const speed = 1.35 + rng() * 1.7;
      const color = i % 5 ? 'gold' : 'silver';
      stars.push({
        x: jet * 0.61, y: TOWER_BASE, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        color, rgb: COLOR_BY_ID[color].rgb, kind: 'kiku', flat: true, size: 0.031,
        intensity: 3.5 + rng() * 1.6, life: 0.85 + rng() * 0.64, trail: 0.17 + rng() * 0.17,
        delay: 7.95 + Math.abs(jet) * 0.12 + rng() * 0.68, gravity: 0.21, streak: 30, seed: rng(),
      });
    }
  }
  return { stars, colors: ['red', 'silver', 'gold', 'orange', 'blue'] };
}

export function christmasLightsPreview(): Stroke[] {
  const { stars, colors } = buildChristmasLights(() => 0.5);
  return colors.map(color => ({
    color, kind: 'botan', width: 0.02, mode: 'dots',
    points: stars.filter(star => star.color === color && star.path).map(star => {
      const { x, y } = star.path![star.path!.length - 1];
      return { x: x * 0.22, y: y * 0.26, w: 0.017 };
    }),
  }));
}
