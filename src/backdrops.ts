export type RGB = [number, number, number];

export interface BackdropSpec {
  id: string;
  name: string;
  shortName: string;
  asset: string;
  /** Layered city plate atlas: top half lighting response, bottom half self-emission. */
  plate: string;
  /** Width / height of one half of the portrait plate atlas. */
  plateAspect: number;
  /** Wide panoramic plate used for landscape framing (kept separate from the portrait crop). */
  plateWide: string;
  plateWideAspect: number;
  /** Waterline height in screen UV, measured from the bottom to match WebGL UV space. */
  horizon: number;
  launchY: number;
  /** Skyline height in portrait and landscape, as a fraction of screen height. */
  skyline: [number, number];
  /** Window brightness, water roughness and current speed. */
  lamps: number;
  roughness: number;
  current: number;
  /** Linear HDR sky gradient from zenith to horizon. */
  skyTop: RGB;
  skyHorizon: RGB;
  /** Optional linear HDR water gradient before wave modulation. Defaults to the reflected sky. */
  water?: { horizon: RGB; near: RGB };
  /** Scattered city glow / haze tint near the horizon. */
  horizonGlow: RGB;
  /** Uses the coastal beach plate path (beach wash, no inland haze). */
  beach?: boolean;
  /** Multiplier for the unlit sky gradient, clouds, stars and coastal ambient. */
  skyGain?: number;
  blueNight?: boolean;
}

export const BACKDROPS: BackdropSpec[] = [
  {
    id: 'harbor',
    name: '夜海',
    shortName: '夜海',
    asset: '/assets/night_v2.jpg',
    plate: '/assets/harbor-coast.png',
    plateAspect: 4096 / 256,
    plateWide: '/assets/harbor-coast.png',
    plateWideAspect: 4096 / 256,
    horizon: 0.25,
    launchY: -5.35,
    skyline: [0.105, 0.13],
    lamps: 0.93,
    roughness: 1.05,
    current: 0.85,
    skyTop: [0.00032, 0.00052, 0.00135],
    skyHorizon: [0.002, 0.003, 0.0058],
    water: { horizon: [0.008, 0.015, 0.027], near: [0.0023, 0.0042, 0.008] },
    horizonGlow: [0.003, 0.0036, 0.005],
    beach: true,
  },
  {
    id: 'harbor-v2',
    name: '夜海 V2',
    shortName: '夜海 V2',
    asset: '/assets/night_v2.jpg',
    plate: '/assets/harbor-coast.png',
    plateAspect: 4096 / 256,
    plateWide: '/assets/harbor-coast.png',
    plateWideAspect: 4096 / 256,
    horizon: 0.25,
    launchY: -5.35,
    skyline: [0.105, 0.13],
    lamps: 0.93,
    roughness: 1.05,
    current: 0.85,
    skyTop: [0.00045, 0.0019, 0.0108],
    skyHorizon: [0.0021, 0.0105, 0.038],
    water: { horizon: [0.012, 0.027, 0.055], near: [0.0032, 0.007, 0.015] },
    horizonGlow: [0.003, 0.006, 0.011],
    beach: true,
    blueNight: true,
  },
  {
    id: 'hongyadong',
    name: '重庆 · 洪崖洞',
    shortName: '洪崖洞',
    asset: '/assets/night-hongyadong.jpg',
    plate: '/assets/city-hongyadong.png',
    plateAspect: 1024 / 672,
    plateWide: '/assets/city-hongyadong-wide.png',
    plateWideAspect: 1792 / 434,
    horizon: 0.218,
    launchY: -5.6,
    skyline: [0.222, 0.278],
    lamps: 0.43,
    roughness: 0.72,
    current: 1.24,
    skyTop: [0.0006, 0.0007, 0.0018],
    skyHorizon: [0.006, 0.0048, 0.008],
    horizonGlow: [0.045, 0.016, 0.005],
  },
  {
    id: 'bund',
    name: '上海 · 外滩',
    shortName: '外滩',
    asset: '/assets/night-bund.jpg',
    plate: '/assets/city-bund.png',
    plateAspect: 1024 / 616,
    plateWide: '/assets/city-bund-wide.png',
    plateWideAspect: 1792 / 376,
    horizon: 0.212,
    launchY: -5.65,
    skyline: [0.23, 0.276],
    lamps: 0.56,
    roughness: 0.6,
    current: 0.78,
    skyTop: [0.00045, 0.0008, 0.0021],
    skyHorizon: [0.005, 0.006, 0.014],
    horizonGlow: [0.018, 0.014, 0.032],
  },
  {
    id: 'victoria',
    name: '香港 · 维港',
    shortName: '维港',
    asset: '/assets/night-victoria.jpg',
    plate: '/assets/city-victoria.png',
    plateAspect: 1024 / 532,
    plateWide: '/assets/city-victoria-wide.png',
    plateWideAspect: 1792 / 342,
    horizon: 0.235,
    launchY: -5.55,
    skyline: [0.205, 0.248],
    lamps: 0.5,
    roughness: 0.91,
    current: 1.09,
    skyTop: [0.0004, 0.0008, 0.0017],
    skyHorizon: [0.003, 0.007, 0.012],
    water: { horizon: [0.009, 0.019, 0.032], near: [0.0025, 0.0054, 0.01] },
    horizonGlow: [0.009, 0.023, 0.035],
  },
];

export const DEFAULT_BACKDROP = BACKDROPS[0];
