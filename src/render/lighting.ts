import { COLOR_BY_ID } from '../firework/types';
import type { ShowSimulation } from '../firework/simulation';
import { projectPoint } from './glutil';

// Cluster the luminous points horizontally so separated bursts retain their own
// colour and position. Divide by the initial population, not the surviving count.
export class BurstLights {
  readonly positions = new Float32Array(6 * 2);
  readonly colors = new Float32Array(6 * 3);
  private weights = new Float32Array(5);

  update(sim: ShowSimulation, matrix: Float32Array, background?: ShowSimulation): void {
    const { positions, colors, weights } = this;
    positions.fill(0);
    colors.fill(0);
    weights.fill(0);
    const add = (x: number, y: number, z: number, rgb: number[], power: number, ground: number) => {
      if (power <= 0) return;
      const p = projectPoint(matrix, x, y, z);
      if (p.w <= 0) return;
      const u = 0.5 + 0.5 * p.x / p.w;
      const v = 0.5 + 0.5 * p.y / p.w;
      // Extinguished points below the waterline must not light up the town.
      const visibility = Math.min(1, Math.max(0, (y - ground) * 2));
      power *= visibility;
      const i = Math.min(4, Math.max(0, Math.floor(2.5 + x * 0.73)));
      weights[i] += power;
      positions[i * 2] += u * power;
      positions[i * 2 + 1] += v * power;
      for (let c = 0; c < 3; c++) colors[i * 3 + c] += rgb[c] * power;
    };
    const addSimulation = (source: ShowSimulation) => {
      const lightGain = source.lightGain;
      for (const shell of source.shells) {
        add(shell.x, shell.y, shell.z, shell.rgb, shell.intensity * 0.007 * lightGain, source.launchY);
      }
      const population = source.spec?.blessing ? source.stars.length : source.spec?.stars.length;
      const scale = 0.75 * lightGain / Math.max(90, source.ambient ? 360 : population ?? 0);
      for (const star of source.stars) {
        if (!star.active) continue;
        const gain = star.hold ? 1 : source.isLive ? 0.72 : 0.26;
        add(star.x, star.y, star.z, star.rgb, star.intensity * scale * gain, source.launchY);
      }
    };
    addSimulation(sim);
    if (background) addSimulation(background);
    for (let i = 0; i < 5; i++) {
      if (!weights[i]) continue;
      positions[2 * i] /= weights[i];
      positions[2 * i + 1] /= weights[i];
    }
    const flashSource = background && sim.flash < 0.05 ? background : sim;
    const flash = projectPoint(matrix, flashSource.flashX, flashSource.flashY, 0);
    positions[10] = 0.5 + 0.5 * flash.x / flash.w;
    positions[11] = 0.5 + 0.5 * flash.y / flash.w;
    const intensity = flashSource.flash * (flashSource.reducedMotion ? 0.15 : 0.68) * flashSource.lightGain;
    const tint = flashSource.flashColor;
    const rgb = tint === 'white' ? [0.68, 0.82, 1] : tint ? COLOR_BY_ID[tint].rgb : [1, 0.82, 0.62];
    colors.set(rgb.map(channel => intensity * channel), 15);
  }
}
