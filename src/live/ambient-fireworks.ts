import { buildLiveCrown, buildShapeStars, mulberry32 } from '../firework/compiler';
import { textVelocity } from '../firework/physics';
import type { ShowSimulation } from '../firework/simulation';
import { buildShapePreset, type ShapeId } from '../presets';
import {
  CAMERA_FOV,
  PALETTE,
  type AmbientShellSpec,
  type StarKind,
  type StarSpec,
} from '../firework/types';

const KINDS: StarKind[] = ['willow', 'kiku', 'botan', 'crackle'];
const SHAPES: ShapeId[] = ['tree', 'heart-deluxe', 'phoenix'];
const SHAPE_SCALE = 0.42;
const SHAPE_STARS = 300;
const SHAPE_GAP = 7.5;

export class AmbientFireworks {
  private nextLaunch = 0;
  private nextShape = 0;
  private slot = 0;
  private volley = 0;
  private colorIndex = 0;
  private shapeIndex = 0;

  reset(): void {
    this.nextLaunch = 0;
    this.nextShape = 2.6 + Math.random() * 1.4;
    this.slot = Math.floor(Math.random() * 12);
    this.volley = 0;
    this.colorIndex = Math.floor(Math.random() * PALETTE.length);
    this.shapeIndex = Math.floor(Math.random() * SHAPES.length);
  }

  update(sim: ShowSimulation, aspect: number): void {
    if (sim.time < this.nextLaunch) return;

    if (!sim.reducedMotion && sim.time >= this.nextShape) {
      this.launchShape(sim, aspect);
      this.nextShape = sim.time + SHAPE_GAP + Math.random() * 1.6;
      // Let the shape finish drawing before the next round of shells climbs past it.
      this.nextLaunch = sim.time + 3.4;
      return;
    }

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

  private launchShape(sim: ShowSimulation, aspect: number): void {
    const id = SHAPES[this.shapeIndex++ % SHAPES.length];
    const rng = mulberry32(Math.floor(Math.random() * 0xffffffff));
    const { stars } = buildShapeStars(buildShapePreset(id, 'gold', 'botan'), rng, false);

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const star of stars) {
      minX = Math.min(minX, star.x);
      maxX = Math.max(maxX, star.x);
      minY = Math.min(minY, star.y);
      maxY = Math.max(maxY, star.y);
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const scale = Math.min(
      SHAPE_SCALE,
      1.45 / Math.max(0.1, (maxX - minX) / 2),
      2.1 / Math.max(0.1, (maxY - minY) / 2),
    );

    const halfWidth = sim.cameraZ * Math.tan(CAMERA_FOV * Math.PI / 360) * aspect;
    const x = (Math.random() * 2 - 1) * Math.max(0, halfWidth - 1.75);
    const height = 6.4 + Math.random();
    const y = sim.launchY + height;

    // Thin the shape out evenly so a full-detail template stays cheap in the background.
    const stride = Math.max(1, stars.length / SHAPE_STARS);
    const shape: StarSpec[] = [];
    for (let i = 0; i < stars.length; i += stride) {
      const star = stars[Math.floor(i)];
      const velocity = textVelocity((star.x - cx) * scale, (star.y - cy) * scale);
      shape.push({
        ...star,
        x,
        y,
        vx: velocity.x,
        vy: velocity.y,
        size: star.size * 0.82,
        intensity: star.intensity * 0.86,
        life: 2.5 + star.seed * 0.9,
        // Compress the template's staged delays so the whole shape lands inside one burst.
        delay: star.delay * 0.5,
        hold: true,
      });
    }

    const spec: AmbientShellSpec = {
      x,
      y,
      flightTime: 1.1 + height * 0.075 + Math.random() * 0.24,
      scale: 0.5,
      stars: shape,
    };
    sim.launchAmbient(spec);
  }
}
