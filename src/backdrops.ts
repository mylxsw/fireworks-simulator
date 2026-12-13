export interface BackdropSpec {
  id: string;
  name: string;
  shortName: string;
  asset: string;
  /** Waterline height in texture UV, measured from the bottom to match WebGL UV space. */
  horizon: number;
}

export const BACKDROPS: BackdropSpec[] = [
  {
    id: 'harbor',
    name: '夜海',
    shortName: '夜海',
    asset: '/assets/night_v2.jpg',
    horizon: 0.279,
  },
  {
    id: 'hongyadong',
    name: '重庆 · 洪崖洞',
    shortName: '洪崖洞',
    asset: '/assets/night-hongyadong.jpg',
    horizon: 0.259,
  },
  {
    id: 'bund',
    name: '上海 · 外滩',
    shortName: '外滩',
    asset: '/assets/night-bund.jpg',
    horizon: 0.29,
  },
  {
    id: 'victoria',
    name: '香港 · 维港',
    shortName: '维港',
    asset: '/assets/night-victoria.jpg',
    horizon: 0.315,
  },
];

export const DEFAULT_BACKDROP = BACKDROPS[0];
