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
  /** Linear HDR sky gradient from zenith to horizon. */
  skyTop: RGB;
  skyHorizon: RGB;
  /** Scattered city glow / haze tint near the horizon. */
  horizonGlow: RGB;
}

export const BACKDROPS: BackdropSpec[] = [
  {
    id: 'harbor',
    name: '夜海',
    shortName: '夜海',
    asset: '/assets/night_v2.jpg',
    plate: '/assets/city-harbor.png',
    plateAspect: 1024 / 326,
    plateWide: '/assets/city-harbor-wide.png',
    plateWideAspect: 1792 / 222,
    horizon: 0.36,
    skyTop: [0.0035, 0.0065, 0.016],
    skyHorizon: [0.018, 0.032, 0.058],
    horizonGlow: [0.07, 0.1, 0.16],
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
    horizon: 0.36,
    skyTop: [0.006, 0.0055, 0.015],
    skyHorizon: [0.03, 0.024, 0.048],
    horizonGlow: [0.2, 0.095, 0.035],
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
    horizon: 0.36,
    skyTop: [0.004, 0.0065, 0.018],
    skyHorizon: [0.022, 0.032, 0.063],
    horizonGlow: [0.11, 0.085, 0.16],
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
    horizon: 0.36,
    skyTop: [0.0035, 0.007, 0.0175],
    skyHorizon: [0.018, 0.036, 0.06],
    horizonGlow: [0.06, 0.105, 0.165],
  },
];

export const DEFAULT_BACKDROP = BACKDROPS[0];
