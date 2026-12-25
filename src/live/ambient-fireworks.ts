import { StyleBag } from '../../shared/ambient.mjs';
import {
  AMBIENT_STYLE_BY_ID,
  AMBIENT_STYLE_IDS,
  buildAmbientStyle,
} from '../firework/ambient-styles';
import type { ShowSimulation } from '../firework/simulation';
import { CAMERA_FOV, type StarSpec } from '../firework/types';

type Dye = StarSpec['rgb'];
// Linear-light pairs. Keep silver ignition points and the two gold cascades.
const TINTS: Record<string, [Dye, Dye]> = {
  lagoon: [[0.015, 0.93, 0.76], [0.09, 0.23, 1]],
  sakura: [[1, 0.055, 0.36], [0.55, 0.09, 1]],
  glacier: [[0.05, 0.43, 1], [0.16, 1, 0.94]],
  citrus: [[1, 0.19, 0.015], [1, 0.72, 0.08]],
  aurora: [[0.08, 1, 0.29], [0.06, 0.6, 1]],
  iris: [[0.46, 0.07, 1], [1, 0.2, 0.59]],
  ruby: [[1, 0.025, 0.08], [1, 0.38, 0.12]],
  twilight: [[0.12, 0.17, 1], [1, 0.11, 0.38]],
};
const TINT_IDS = Object.keys(TINTS);

export class AmbientFireworks {
  count = 3;
  interval = 0.6;
  styles: string[] = [...AMBIENT_STYLE_IDS];
  private nextLaunch = 0;
  private slot = 0;
  private tintBag = new StyleBag();
  private styleBag = new StyleBag();

  reset(): void {
    this.nextLaunch = 0;
    this.slot = Math.floor(Math.random() * 12);
  }

  update(sim: ShowSimulation, aspect: number, onLaunch?: (style: string) => void): void {
    if (sim.time < this.nextLaunch) return;

    const count = Math.max(1, Math.round(this.count));
    for (let i = 0; i < count; i += 1) {
      const style = this.launch(sim, aspect, i * 0.13);
      onLaunch?.(style);
    }
    const interval = Math.max(0.1, this.interval);
    this.nextLaunch = sim.time + interval + Math.random() * interval * 0.15;
  }

  launch(sim: ShowSimulation, aspect: number, delay: number, style?: string): string {
    const columns = aspect > 0.9 ? 6 : 4;
    // Cycle across the sky in a staggered order instead of clustering at the centre.
    this.slot = (this.slot + (columns === 6 ? 5 : 7)) % (columns * 3);
    const halfWidth = sim.cameraZ * Math.tan(CAMERA_FOV * Math.PI / 360) * aspect;
    const column = this.slot % columns;
    const row = Math.floor(this.slot / columns);
    const x = (2 * (column + 0.24 + Math.random() * 0.52) / columns - 1) * Math.max(0.3, halfWidth - 0.72);
    const height = 4.6 + 2.3 * row + Math.random() * 1.1;
    const y = sim.launchY + height;
    const scale = 0.5 + Math.random() * 0.36;
    const styleId = style ?? this.pickStyle();
    const flightTime = 1.1 + height * 0.075 + Math.random() * 0.24;
    this.tintBag.peek(TINT_IDS);
    const [primary, accent] = TINTS[this.tintBag.take()];
    // Blue marks the primary layer. Builders use violet, pink or gold for accents.
    const stars = buildAmbientStyle(styleId, { x, y, color: 'blue', rng: Math.random, scale });
    const fixedPalette = styleId.startsWith('tree-');
    const gilded = styleId === 'willow' || styleId === 'palm';
    for (const star of stars) {
      if (styleId === 'ring') star.flat = true;
      if (fixedPalette || star.color === 'white' || (gilded && star.color !== 'blue')) continue;
      star.rgb = star.color === 'blue' ? primary : accent;
    }
    sim.launchAmbient({ x, y, flightTime, scale, stars }, delay);
    return styleId;
  }

  private pickStyle(): string {
    const allowed = this.styles.filter((id) => AMBIENT_STYLE_BY_ID.has(id));
    const pool = allowed.length ? allowed : AMBIENT_STYLE_IDS;
    this.styleBag.peek(pool);
    return this.styleBag.take();
  }
}
