import { buildLiveCrown } from '../firework/compiler';
import type { ShowSimulation } from '../firework/simulation';
import { CAMERA_FOV, PALETTE, type StarKind } from '../firework/types';

const KINDS: StarKind[] = ['willow', 'kiku', 'botan', 'crackle'];

export class AmbientFireworks {
  private nextLaunch = 0;
  private slot = 0;
  private volley = 0;
  private colorIndex = 0;

  reset(): void {
    this.nextLaunch = 0;
    this.slot = Math.floor(Math.random() * 12);
    this.volley = 0;
    this.colorIndex = Math.floor(Math.random() * PALETTE.length);
  }

  update(sim: ShowSimulation, aspect: number): void {
    if (sim.time < this.nextLaunch) return;

    this.launch(sim, aspect, 0);
    const cascade = !sim.reducedMotion && this.volley++ % 7 === 0;
    if (cascade) {
      this.launch(sim, aspect, 0.12);
      this.launch(sim, aspect, 0.26);
    }
    const interval = sim.reducedMotion ? 1.05 : cascade ? 0.58 : 0.28;
    this.nextLaunch = sim.time + interval + Math.random() * 0.19;
  }

  private launch(sim: ShowSimulation, aspect: number, delay: number): void {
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
    const kind = KINDS[Math.floor(Math.random() * KINDS.length)];
    const scale = 0.5 + Math.random() * 0.36;
    const flightTime = 1.1 + height * 0.075 + Math.random() * 0.24;
    sim.launchAmbient({
      x, y, flightTime, scale,
      stars: buildLiveCrown(color, x, y, Math.random, scale, kind),
    }, delay);
  }
}
