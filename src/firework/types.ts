import catalog from '../../shared/firework-catalog.json';

export type StarKind = 'botan' | 'kiku' | 'crackle' | 'willow';

export type ColorId = 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'violet' | 'white' | 'gold' | 'pink' | 'silver';

export interface PaletteColor {
  id: ColorId;
  name: string;
  hex: string;
  rgb: [number, number, number];
  glow: string;
}

export interface StrokePoint {
  x: number;
  y: number;
  w: number;
}

export interface Stroke {
  points: StrokePoint[];
  color: ColorId;
  kind: StarKind;
  width: number;
  /** Rasterized text uses independent dots instead of a connected polyline. */
  mode?: 'line' | 'dots';
  /** Preset-only density multiplier for detailed shapes, clamped to [1, 2]. */
  boost?: number;
  /** Radius multiplier for individual lights in a dotted preset. */
  dotScale?: number;
  /** Preset-only extra launch delay in seconds, spread from the first to the last star. */
  sweep?: number;
  /** Preset-only launch delay in seconds before this stroke starts to appear. */
  delay?: number;
}

export interface StarSpec {
  z?: number;
  coolBlue?: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Explicit depth velocity for spherical layers, bypassing random projection. */
  vz?: number;
  /** Linear drag per second for a spherical particle. */
  sphereDrag?: number;
  /** Position keyframes in seconds after this point lights up. */
  path?: { at: number; x: number; y: number }[];
  /** Colour change timed from the particle's ignition. */
  cooling?: { at: number; rgb: StarSpec['rgb'] };
  kind: StarKind;
  color: ColorId;
  rgb: [number, number, number];
  size: number;
  life: number;
  intensity: number;
  trail: number;
  delay: number;
  seed: number;
  /** Signed terminal speed for individual live lettering stars. */
  textFall?: number;
  /** Shape stars stop at their target; ambient and satellite stars keep flying. */
  hold?: boolean;
  /** Gravity multiplier for stars that never settle, so ambient shells linger. */
  gravity?: number;
  /** Maximum streak length as a multiple of star width; radiant shells exceed the default. */
  streak?: number;
  flat?: boolean;
}

export interface SatelliteStarSpec {
  vx: number;
  vy: number;
  kind: StarKind;
  rgb: [number, number, number];
  size: number;
  life: number;
  intensity: number;
  trail: number;
  seed: number;
}

export interface SatelliteSpec {
  color?: ColorId;
  delay: number;
  x: number;
  y: number;
  flare: number;
  stars: SatelliteStarSpec[];
}

export interface AmbientShellSpec {
  x: number;
  y: number;
  flightTime: number;
  scale: number;
  stars: StarSpec[];
}

export interface ShowBurst {
  stars: StarSpec[];
  colors: ColorId[];
  sourceCount?: number;
}

export interface FireworkSpec {
  /** Shared centre of the rising shell, flash, smoke and expanding text. */
  burstY?: number;
  centers?: { x: number; y: number; delay: number; color?: ColorId; flightTime?: number }[];
  stars: StarSpec[];
  satellites: SatelliteSpec[];
  seed: number;
  burstTime: number;
  coastTime?: number;
  duration: number;
  sourceCount: number;
  /** Distinct ink colors in the source drawing. */
  colorCount: number;
  /** Name of a staged show, shown on the result card. */
  title?: string;
  /** Seconds after the first burst when the photo is taken; defaults to the single-shell moment. */
  peakDelay?: number;
  /** Staged shows with procedural bursts use live-style free-star physics and glow. */
  liveFx?: boolean;
  blessing?: boolean;
}

export const PALETTE: PaletteColor[] = [
  { id: 'red', name: '绯红', hex: '#ff4b3e', rgb: [1.0, 0.16, 0.09], glow: 'rgba(255, 75, 62, .6)' },
  { id: 'orange', name: '琥珀', hex: '#ff9838', rgb: [1.0, 0.42, 0.08], glow: 'rgba(255, 152, 56, .6)' },
  { id: 'yellow', name: '流金', hex: '#ffd45e', rgb: [1.0, 0.76, 0.2], glow: 'rgba(255, 212, 94, .6)' },
  { id: 'green', name: '青翠', hex: '#66e6a5', rgb: [0.25, 1.0, 0.5], glow: 'rgba(102, 230, 165, .55)' },
  { id: 'blue', name: '星蓝', hex: '#61a8ff', rgb: [0.2, 0.52, 1.0], glow: 'rgba(97, 168, 255, .6)' },
  { id: 'violet', name: '暮紫', hex: '#b07cff', rgb: [0.55, 0.28, 1.0], glow: 'rgba(176, 124, 255, .6)' },
  { id: 'white', name: '月白', hex: '#fff3d8', rgb: [1.0, 0.94, 0.82], glow: 'rgba(255, 243, 216, .7)' },
  { id: 'gold', name: '暖金', hex: '#ffc46b', rgb: [1.0, 0.58, 0.18], glow: 'rgba(255, 196, 107, .65)' },
];

/** Template-only colors: usable by presets, never offered as a brush swatch. */
export const PRESET_COLORS: PaletteColor[] = [
  { id: 'pink', name: '樱粉', hex: '#ff86b8', rgb: [1.0, 0.36, 0.6], glow: 'rgba(255, 134, 184, .6)' },
  { id: 'silver', name: '银白', hex: '#edf6ff', rgb: [0.84, 0.96, 1.0], glow: 'rgba(237, 246, 255, .6)' },
];

export const COLOR_BY_ID: Record<ColorId, PaletteColor> = Object.fromEntries(
  [...PALETTE, ...PRESET_COLORS].map((color) => [color.id, color]),
) as Record<ColorId, PaletteColor>;

export interface KindSpec {
  id: StarKind;
  name: string;
  copy: string;
  size: number;
  life: number;
  intensity: number;
  trail: number;
}

export const KINDS: KindSpec[] = [
  { id: 'botan', name: '牡丹', copy: '饱满圆点', size: 0.055, life: 3.2, intensity: 1.5, trail: 0.035 },
  { id: 'kiku', name: '菊', copy: '长尾发光', size: 0.048, life: 3.9, intensity: 1.8, trail: 0.075 },
  { id: 'crackle', name: '先割', copy: '末段爆裂', size: 0.044, life: 3.3, intensity: 1.6, trail: 0.045 },
  { id: 'willow', name: '柳', copy: '下垂余辉', size: 0.042, life: 4.6, intensity: 1.3, trail: 0.18 },
];

export const KIND_BY_ID: Record<StarKind, KindSpec> = Object.fromEntries(
  KINDS.map((kind) => [kind.id, kind]),
) as Record<StarKind, KindSpec>;

export const PAPER = { x: 2, y: 3 };
export const MAX_LIVE_DOTS = 3840;
// Ease in spacing and stroke adjustments above the old 200% point budget.
export function denseTextFactor(points: number): number {
  return Math.min(1, Math.max(0, (points - 1440) / 1200));
}

export const MAX_STARS = 2400;
/** Star ceiling for preset shapes that ask for extra density. */
export const MAX_STARS_BOOSTED = 3400;
export const TARGET_STARS = 1200;

// World mapping: the drawing is a 2:3 plane in front of the camera.
export const WORLD_SCALE_X = 3.2;
export const WORLD_SCALE_Y = 4.8;
export const TARGET_Y_OFFSET = 1.55;
export const SPHERE_DRAG = 1.52;
export const GRAVITY = 9.80665;
export const DRAG = 0.038;
export const TARGET_TIME = 1.2;
export const BURST_TIME = catalog.timing.defaultAscent;
export const LIVE_BLESSING_ASCENT = catalog.timing.singleBlessingAscent;
export const SHOW_DURATION = 7.4;
export const LIVE_PLAYBACK_TAIL = 0.55;
export const CAMERA_Z = 18;
export const CAMERA_Y = -1.5;
export const CAMERA_FOV = 45;
export const BACKDROP_ASPECT = 1024 / 1792;
