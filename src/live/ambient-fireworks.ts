import {
  AMBIENT_STYLE_BY_ID,
  AMBIENT_STYLE_IDS,
  buildAmbientStyle,
} from '../firework/ambient-styles';
import type { ShowSimulation } from '../firework/simulation';
import { CAMERA_FOV, PALETTE } from '../firework/types';

export class AmbientFireworks {
  count = 3;
  interval = 0.6;
  styles: string[] = [...AMBIENT_STYLE_IDS];
  private nextLaunch = 0;
  private slot = 0;
  private colorIndex = 0;
  private styleBag: string[] = [];
  private stylePoolKey = '';

  reset(): void {
    this.nextLaunch = 0;
    this.slot = Math.floor(Math.random() * 12);
    this.colorIndex = Math.floor(Math.random() * PALETTE.length);
    this.styleBag = [];
  }

  update(sim: ShowSimulation, aspect: number): void {
    if (sim.time < this.nextLaunch) return;

    const count = Math.max(1, Math.round(this.count));
    for (let i = 0; i < count; i += 1) {
      this.launch(sim, aspect, i * 0.13);
    }
    const interval = Math.max(0.1, this.interval);
    this.nextLaunch = sim.time + interval + Math.random() * interval * 0.15;
  }

  launch(sim: ShowSimulation, aspect: number, delay: number, style?: string): void {
    const columns = aspect > 0.9 ? 6 : 4;
    // Cycle across the sky in a staggered order instead of clustering at the centre.
    this.slot = (this.slot + (columns === 6 ? 5 : 7)) % (columns * 3);
    const halfWidth = sim.cameraZ * Math.tan(CAMERA_FOV * Math.PI / 360) * aspect;
    const column = this.slot % columns;
    const row = Math.floor(this.slot / columns);
    const x = (2 * (column + 0.24 + Math.random() * 0.52) / columns - 1) * Math.max(0.3, halfWidth - 0.72);
    const height = 4.6 + 2.3 * row + Math.random() * 1.1;
    const y = sim.launchY + height;
    const color = PALETTE[this.colorIndex].id;
    this.colorIndex = (this.colorIndex + 3) % PALETTE.length;
    const scale = 0.5 + Math.random() * 0.36;
    const styleId = style ?? this.pickStyle();
    const flightTime = 1.1 + height * 0.075 + Math.random() * 0.24;
    sim.launchAmbient({
      x, y, flightTime, scale,
      stars: buildAmbientStyle(styleId, { x, y, color, rng: Math.random, scale }),
    }, delay);
  }

  private pickStyle(): string {
    const allowed = this.styles.filter((id) => AMBIENT_STYLE_BY_ID.has(id));
    const pool = allowed.length ? allowed : AMBIENT_STYLE_IDS;
    const key = pool.join('|');
    if (key !== this.stylePoolKey) {
      this.stylePoolKey = key;
      this.styleBag = [];
    }
    if (!this.styleBag.length) {
      this.styleBag = [...pool];
      for (let i = this.styleBag.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [this.styleBag[i], this.styleBag[j]] = [this.styleBag[j], this.styleBag[i]];
      }
    }
    return this.styleBag.pop() ?? pool[0];
  }
}
