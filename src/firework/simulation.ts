import { rk4Step, textDrag, TEXT_DRAG, TERMINAL_VY } from './physics';
import {
  BURST_TIME,
  COLOR_BY_ID,
  type ColorId,
  GRAVITY, SPHERE_DRAG,
  SHOW_DURATION,
  TARGET_TIME,
  type AmbientShellSpec,
  type FireworkSpec,
  type SatelliteSpec,
  type StarKind,
  type StarSpec,
  type Stroke,
} from './types';

export interface FireworkStar {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
  baseIntensity: number;
  intensity: number;
  trail: number;
  rgb: [number, number, number];
  kind: StarKind;
  seed: number;
  spawned: boolean;
  settled: boolean;
  active: boolean;
  shedTimer: number;
  smokeDistance?: number;
  grain?: { fall: number; drag: number; travel: number; color: StarSpec['rgb'] };
  hold: boolean;
  gravity: number;
  streak?: number;
  spherical?: boolean;
  sphereDrag?: number;
  path?: StarSpec['path'];
  cooling?: NonNullable<StarSpec['cooling']> & { initial: StarSpec['rgb'] };
  coolBlue?: boolean;
  emberRgb?: StarSpec['rgb'];
}

interface FlyingShell extends FireworkStar {
  targetX: number;
  targetY: number;
  launchAt: number;
  flightTime: number;
  coastTime: number;
  trailCutoff: number;
  ambientBurst?: AmbientShellSpec;
}

export interface Spark {
  gravity: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
  intensity: number;
  trail: number;
  rgb: [number, number, number];
  active: boolean;
}

export interface SmokePuff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
  rotation: number;
  rotationSpeed: number;
  opacity: number;
  baseOpacity: number;
  variant: number;
  phase: number;
  wisp?: boolean;
}

export const MAX_SMOKE = 1024;
const GROUND_Y = -3.35;
export { SPHERE_DRAG };
const DT = 1 / 120;
const IDLE_CAMERA_Z = 20.6;
const BURST_CAMERA_Z = IDLE_CAMERA_Z - 2.6;
const CAMERA_SETTLE = 0.35;
const AMBIENT_ASCENT_GAIN = 0.36;
const AMBIENT_LIGHT_GAIN = 0.78;
const AMBIENT_SMOKE = { coreCount: 0.6, trailShare: 0.08, size: 0.7, opacity: 0.72, life: 0.65 };
const LIVE_FX_SMOKE = { size: 0.5, opacity: 0.2, life: 0.32 };

function mkRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A spherical spray for free embers, while lettering stays on its focal plane.
function spreadVelocity(vx: number, vy: number, seed: number) {
  const depth = 2 * ((seed * 37) % 1) - 1;
  const radial = Math.sqrt(1 - depth * depth);
  return { vx: vx * radial, vy: vy * radial, vz: Math.hypot(vx, vy) * depth };
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export class ShowSimulation {
  spec: FireworkSpec | null = null;
  ambient = false;
  ambientBrightnessScale = 1;
  mainBrightnessScale = 1;
  time = 0;
  stars: FireworkStar[] = [];
  sparks: Spark[] = [];
  smoke: SmokePuff[] = [];
  shells: FlyingShell[] = [];
  flash = 0;
  flashAge = 0;
  flashColor?: ColorId;
  flashX = 0;
  flashY = 0;
  justBurst = false;
  reducedMotion = false;
  cameraZ = IDLE_CAMERA_Z;
  shakeX = 0;
  shakeY = 0;

  private rng: () => number = Math.random;
  private smokeRng: () => number = Math.random;
  private launchCameraZ = IDLE_CAMERA_Z;
  private accumulator = 0;
  private shellTrailTimer = 0;
  private burstIndex = 0;
  private smokeVariant = 0;
  private starIndex = 0;
  private satellites: { spec: SatelliteSpec; fired: boolean }[] = [];
  private pending: { at: number; star: StarSpec; origin?: { x: number; y: number } }[] = [];

  launchY = GROUND_Y;

  get isLive(): boolean {
    return this.ambient || this.spec?.burstY !== undefined || this.spec?.liveFx === true;
  }

  get hasEffects(): boolean {
    return this.ambient || this.spec !== null || this.smoke.length > 0;
  }

  get lightGain(): number {
    return this.ambient ? AMBIENT_LIGHT_GAIN * this.ambientBrightnessScale : this.mainBrightnessScale;
  }

  start(spec: FireworkSpec, reducedMotion: boolean, groundY = GROUND_Y, keepSmoke = false, cameraZ?: number): void {
    this.reset(spec.seed, reducedMotion, groundY, keepSmoke);
    if (cameraZ !== undefined) this.launchCameraZ = this.cameraZ = cameraZ;
    this.spec = spec;
    this.satellites = spec.satellites.map((sat) => ({ spec: sat, fired: false }));

    this.addShells(spec, 0);
  }

  // A timed production can learn its participants after the first launch.
  // Append in launch order without resetting the camera, stars, smoke or light.
  queueLive(spec: FireworkSpec, launchAt: number): void {
    if (!this.spec?.blessing || !this.spec.centers || !spec.centers) throw new Error('missing live timeline');
    this.spec.centers.push(...spec.centers);
    this.addShells(spec, launchAt);
    const burst = launchAt + spec.burstTime;
    for (const star of spec.stars) this.pending.push({ at: burst + star.delay, star });
    this.pending.sort((a, b) => a.at - b.at);
    for (const sat of spec.satellites) {
      const delay = burst - this.spec.burstTime + sat.delay;
      this.satellites.push({ spec: { ...sat, delay }, fired: false });
    }
  }

  private addShells(spec: FireworkSpec, launchAt: number): void {
    const initial = this.makeShell();
    const centers = spec.centers ?? [{ x: 0, y: spec.burstY ?? 0, delay: 0 }];
    for (const center of centers) {
      const flightTime = center.flightTime ?? spec.burstTime;
      const launchRgb = spec.burstY === undefined && center.color ? COLOR_BY_ID[center.color].rgb : undefined;
      this.shells.push({
        ...initial,
        x: center.x * 0.55,
        rgb: launchRgb ?? initial.rgb,
        emberRgb: launchRgb,
        // Live text sheds no rising shell; staged shows keep theirs.
        intensity: spec.centers && spec.burstY !== undefined ? 0 : initial.intensity,
        targetX: center.x,
        targetY: center.y,
        launchAt: launchAt + center.delay + (spec.burstTime - flightTime),
        flightTime,
        coastTime: spec.coastTime ?? 0,
        trailCutoff: spec.centers ? 0.14 : 0.47,
      });
    }
  }

  startAmbient(reducedMotion: boolean, groundY: number, keepSmoke = false): void {
    this.reset(Math.floor(Math.random() * 0xffffffff), reducedMotion, groundY, keepSmoke);
    this.ambient = true;
    this.cameraZ = BURST_CAMERA_Z - CAMERA_SETTLE;
  }

  launchAmbient(spec: AmbientShellSpec, delay = 0): void {
    if (!this.ambient) return;
    const shell = this.makeShell();
    const scale = 0.66 + spec.scale * 0.34;
    this.shells.push({
      ...shell,
      x: spec.x * 0.55,
      size: shell.size * scale,
      baseIntensity: shell.baseIntensity * scale * AMBIENT_ASCENT_GAIN,
      intensity: 0,
      targetX: spec.x,
      targetY: spec.y,
      launchAt: this.time + delay,
      flightTime: spec.flightTime,
      coastTime: 0.12,
      trailCutoff: 0.14,
      ambientBurst: spec,
    });
  }

  private reset(seed: number, reducedMotion: boolean, groundY: number, keepSmoke: boolean): void {
    this.end(keepSmoke);
    this.launchY = groundY;
    this.reducedMotion = reducedMotion;
    this.time = 0;
    this.flashAge = 0;
    this.flashX = 0;
    this.flashY = 0;
    this.justBurst = false;
    this.accumulator = 0;
    this.shellTrailTimer = 0;
    this.burstIndex = 0;
    this.smokeVariant = 0;
    this.starIndex = 0;
    this.satellites = [];
    this.pending = [];
    this.rng = mkRng((seed ^ 0x9e3779b9) >>> 0);
    this.smokeRng = mkRng((seed ^ 0xc4ceb9fe) >>> 0);
    this.launchCameraZ = keepSmoke ? this.cameraZ : IDLE_CAMERA_Z;
    this.cameraZ = this.launchCameraZ;
  }

  private makeShell(): FireworkStar {
    return {
      x: 0,
      y: this.launchY,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      age: 0,
      life: 99,
      size: 0.074,
      baseIntensity: 9,
      intensity: 9,
      trail: 0.075,
      rgb: [1.0, 0.72, 0.4],
      kind: 'botan',
      seed: this.rng(),
      spawned: true,
      settled: false,
      active: true,
      shedTimer: 0,
      hold: false,
      gravity: 1,
    };
  }

  end(keepSmoke = false): void {
    this.spec = null;
    this.ambient = false;
    this.stars = [];
    this.sparks = [];
    this.shells = [];
    this.flash = 0;
    this.flashColor = undefined;
    this.shakeX = 0;
    this.shakeY = 0;
    if (!keepSmoke) this.smoke = [];
  }

  update(delta: number): void {
    // Audio runs on wall time. Catch up missed frames using fixed physics steps.
    const catchUp = this.spec?.liveFx;
    const dt = Math.min(catchUp ? this.spec!.duration - this.time : 0.05, Math.max(0, delta));
    if (!this.spec && !this.ambient) {
      this.updateSmoke(dt);
      // Keep the visible plume in the same framing until it has dispersed.
      if (!this.smoke.length) {
        this.cameraZ += (IDLE_CAMERA_Z - this.cameraZ) * (1 - Math.exp(-dt * 2.8));
      }
      return;
    }
    this.accumulator += dt;
    let steps = 0;
    while (this.accumulator >= DT && (catchUp || steps < 8)) {
      this.step(DT);
      this.accumulator -= DT;
      steps += 1;
    }
    this.updateCamera();
  }

  private step(dt: number): void {
    const spec = this.spec;
    this.time += dt;
    this.justBurst = false;

    if (this.burstIndex < this.shells.length) this.updateShell(dt);
    if (this.ambient || (spec && this.time >= spec.burstTime)) {
      this.spawnPending();
      this.updateStars(dt);
    }
    this.updateSmoke(dt);
    this.updateSparks(dt);

    this.checkSatellites();

    this.flash *= Math.exp(-dt * 7.5);
    if (this.flash < 0.002) this.flash = 0;
    this.flashAge += dt;
  }

  private updateShell(dt: number): void {
    this.shellTrailTimer -= dt;
    const emit = this.shellTrailTimer <= 0;
    if (emit) this.shellTrailTimer = 0.014;
    let flying = 0;
    for (let i = this.burstIndex; i < this.shells.length; i++) {
      const shell = this.shells[i];
      const age = this.time - shell.launchAt;
      if (age >= shell.flightTime) {
        shell.intensity = 0;
        if (shell.ambientBurst) {
          this.burstCore(shell.targetX, shell.targetY, shell.ambientBurst.scale);
          const origin = { x: shell.targetX, y: shell.targetY };
          let queued = false;
          for (const star of shell.ambientBurst.stars) {
            if (star.delay > 0) {
              this.pending.push({ at: this.time + star.delay, star, origin });
              queued = true;
            } else {
              this.spawnStar(star, origin);
            }
          }
          if (queued) this.pending.sort((a, b) => a.at - b.at);
        } else {
          this.burst(i);
          this.burstIndex++;
        }
        continue;
      }
      if (age >= 0) this.moveShell(shell, emit, age);
      if (this.ambient) this.shells[flying++] = shell;
    }
    if (this.ambient) this.shells.length = flying;
  }

  private moveShell(shell: FlyingShell, emit: boolean, age: number): void {
    const t = Math.min(1, age / shell.flightTime);
    const eased = t * (2 - t);
    const drift = Math.sin(t * Math.PI) * 0.095;
    const height = shell.targetY - this.launchY;
    shell.x = drift + shell.targetX * (0.55 + 0.45 * eased);
    shell.y = this.launchY + height * eased;
    shell.vy = height * 2 * (1 - t) / shell.flightTime;
    shell.age = age;
    shell.intensity = shell.baseIntensity * (0.88 - 0.65 * smoothstep(0.72, 1, t));

    if (shell.coastTime) {
      const remaining = shell.flightTime - shell.coastTime - age;
      shell.intensity *= smoothstep(0, 0.45, remaining);
      if (remaining < shell.trailCutoff) return;
    }
    if (emit) {
      const count = this.reducedMotion || this.ambient ? 2 : 3;
      const gain = this.ambient ? AMBIENT_ASCENT_GAIN : 1;
      for (let i = 0; i < count; i += 1) {
        this.addSpark(
          shell.x + (this.rng() - 0.5) * 0.05,
          shell.y + (this.rng() - 0.5) * 0.05,
          (this.rng() - 0.5) * 0.1,
          (this.rng() - 0.5) * 0.35,
          -this.rng() * 0.55,
          (this.rng() - 0.5) * 0.2,
          0.38 + this.rng() * 0.35,
          0.017 + this.rng() * 0.008,
          shell.emberRgb ?? [1.0, 0.52 + this.rng() * 0.2, 0.2],
          (2.2 + this.rng() * 1.8) * gain,
          0.035,
        );
      }
    }
  }

  private burst(index: number): void {
    const spec = this.spec;
    if (!spec) return;
    const origin = spec.centers?.[index];
    this.flashColor = origin?.color;
    this.burstCore(origin?.x ?? 0, origin?.y ?? spec.burstY ?? 0);
    // All later inscriptions already have absolute spawn times in the same queue.
    if (index > 0) return;
    for (const star of spec.stars) {
      if (star.delay > 0) {
        this.pending.push({ at: spec.burstTime + star.delay, star });
      } else {
        this.spawnStar(star);
      }
    }
    this.pending.sort((a, b) => a.at - b.at);
    this.starIndex = 0;
  }

  private burstCore(x: number, y: number, scale = 1): void {
    const liveFx = this.spec?.liveFx === true;
    this.flash = (liveFx ? 1.15 : 2.0) * scale;
    this.flashAge = 0;
    this.flashX = x;
    this.flashY = y;
    this.justBurst = true;

    const coreRgb: StarSpec['rgb'] = this.flashColor === 'silver' ? COLOR_BY_ID.silver.rgb : [1.0, 0.82, 0.58];
    const flashSize = liveFx ? 0.66 : 1;
    const flashLife = liveFx ? 0.72 : 1;
    for (let i = 0; i < 4; i += 1) {
      this.stars.push({
        x: x + (this.rng() - 0.5) * 0.25 * scale,
        y: y + (this.rng() - 0.5) * 0.25 * scale,
        z: 0,
        vx: (this.rng() - 0.5) * 0.2,
        vy: (this.rng() - 0.5) * 0.2,
        vz: 0,
        age: 0,
        life: (0.16 + this.rng() * 0.12) * flashLife,
        size: (0.2 + this.rng() * 0.12) * scale * flashSize,
        baseIntensity: (6 + this.rng() * 2.5) * scale * (liveFx ? 0.45 : 1),
        intensity: 6 * scale,
        trail: 0.02,
        rgb: coreRgb,
        kind: 'botan',
        seed: this.rng(),
        spawned: true,
        settled: false,
        active: true,
        shedTimer: 0,
        hold: true,
        gravity: 1,
      });
    }

    const live = this.isLive;
    const shellScale = this.spec?.liveFx ? 0.18 : 1;
    const count = (this.reducedMotion ? 4 : 10) * scale * shellScale;
    const puffCount = this.ambient
      ? Math.max(1, Math.round(count * AMBIENT_SMOKE.coreCount))
      : Math.max(1, Math.round(count));
    this.addSmoke(x, y, puffCount, (live ? 0.68 : 1) * scale, (live ? 0.72 : 1) * scale);
  }

  private shedSmoke(star: FireworkStar): void {
    // Leave room for the next burst's core even during a full live batch.
    if (this.smoke.length >= MAX_SMOKE - 24) return;
    // Sample by distance so the wisps stay continuous as the embers slow.
    const speed = Math.hypot(star.vx, star.vy, star.vz);
    star.smokeDistance = (star.smokeDistance ?? 0) + speed * DT;
    if (star.smokeDistance < 0.16) return;
    star.smokeDistance -= 0.16;
    const curl = 0.12 * Math.sin(19 * star.age + star.seed * 42);
    const rand = this.smokeRng;
    const profile = this.ambient ? AMBIENT_SMOKE : this.spec?.liveFx ? LIVE_FX_SMOKE : undefined;
    this.smoke.push({
      x: star.x, y: star.y, z: star.z,
      vx: star.vx * 0.09 + curl, vy: star.vy * 0.08 - curl, vz: star.vz * 0.06,
      age: 0, life: (2.7 + rand() * 1.5) * (profile?.life ?? 1),
      size: (0.23 + rand() * 0.16) * (profile?.size ?? 1),
      rotation: rand() * Math.PI * 2, rotationSpeed: curl * 3,
      opacity: 0, baseOpacity: (0.13 + rand() * 0.13) * (profile?.opacity ?? 1),
      variant: this.smokeVariant++ % 4,
      phase: star.seed * Math.PI * 2,
      wisp: true,
    });
  }

  private spawnStar(star: StarSpec, origin?: { x: number; y: number }): void {
    const free = star.hold === false;
    const k = textDrag(star.textFall ?? TERMINAL_VY);
    const drag = Math.exp(-k * DT);
    this.stars.push({
      x: free || this.spec?.centers ? star.x : origin?.x ?? 0,
      y: free || this.spec?.centers ? star.y : origin?.y ?? this.spec?.burstY ?? 0,
      z: star.z ?? 0,
      coolBlue: star.coolBlue,
      cooling: star.cooling && { ...star.cooling, initial: star.rgb },
      emberRgb: star.color === 'silver' ? star.rgb : undefined,
      spherical: star.vz !== undefined,
      sphereDrag: star.sphereDrag,
      path: star.path,
      ...(free && !star.flat && star.vz === undefined
        ? spreadVelocity(star.vx, star.vy, star.seed)
        : { vx: star.vx, vy: star.vy, vz: star.vz ?? 0 }),
      age: 0,
      life: star.life,
      size: star.size,
      baseIntensity: star.intensity,
      intensity: star.intensity,
      trail: star.trail,
      rgb: [star.rgb[0], star.rgb[1], star.rgb[2]],
      kind: star.kind,
      seed: star.seed,
      spawned: false,
      settled: false,
      active: true,
      shedTimer: free ? star.seed * 0.04 : 0.05 + star.seed * 0.25,
      grain: star.textFall === undefined ? undefined : {
        fall: star.textFall, drag, travel: (1 - drag) / k, color: star.rgb,
      },
      hold: star.hold !== false,
      gravity: free ? (star.gravity ?? 1) : 1,
      streak: star.streak,
    });
  }

  private spawnPending(): void {
    if (!this.pending.length) return;
    let index = 0;
    while (index < this.pending.length && this.pending[index].at <= this.time) {
      this.spawnStar(this.pending[index].star, this.pending[index].origin);
      index += 1;
    }
    if (index) this.pending.splice(0, index);
  }

  private addSmoke(cx: number, cy: number, count: number, spread: number, sizeScale: number): void {
    const rand = this.smokeRng;
    const profile = this.ambient ? AMBIENT_SMOKE : this.spec?.liveFx ? LIVE_FX_SMOKE : undefined;
    const overflow = this.smoke.length + count - MAX_SMOKE;
    if (overflow > 0) this.smoke.splice(0, overflow);
    for (let i = 0; i < count; i += 1) {
      const angle = rand() * Math.PI * 2;
      const radius = rand() * 0.86 * spread;
      const directionX = Math.cos(angle);
      const directionY = Math.sin(angle);
      this.smoke.push({
        x: cx + directionX * radius,
        y: cy + directionY * radius * 0.7,
        z: (rand() - 0.5) * 2.2,
        vx: directionX * (0.3 + rand() * 0.65) * spread,
        vy: directionY * (0.2 + rand() * 0.62) * spread,
        vz: (rand() - 0.5) * 0.32,
        age: 0,
        life: (4.1 + rand() * 1.6) * (profile?.life ?? 1),
        size: (0.95 + rand() * 1.7) * sizeScale * (profile?.size ?? 1),
        rotation: rand() * Math.PI * 2,
        rotationSpeed: (rand() - 0.5) * 0.48,
        opacity: 0,
        baseOpacity: (0.18 + rand() * 0.18) * (profile?.opacity ?? 1),
        variant: this.smokeVariant++ % 4,
        phase: angle,
      });
    }
  }

  private checkSatellites(): void {
    const spec = this.spec;
    if (!spec) return;
    for (const pending of this.satellites) {
      if (pending.fired) continue;
      if (this.time < spec.burstTime + pending.spec.delay) continue;
      pending.fired = true;
      this.igniteSatellite(pending.spec);
    }
  }

  private igniteSatellite(sat: SatelliteSpec): void {
    for (const star of sat.stars) {
      this.stars.push({
        x: sat.x,
        y: sat.y,
        z: 0,
        ...spreadVelocity(star.vx, star.vy, star.seed),
        age: 0,
        life: star.life,
        size: star.size,
        baseIntensity: star.intensity,
        intensity: star.intensity,
        trail: star.trail,
        rgb: [star.rgb[0], star.rgb[1], star.rgb[2]],
        kind: star.kind,
        seed: star.seed,
        spawned: false,
        settled: false,
        active: true,
        shedTimer: 0.05 + star.seed * 0.25,
        hold: false,
        gravity: 0.5,
      });
    }
    this.flashColor = sat.color;
    this.flash = Math.max(this.flash, sat.flare);
    this.flashAge = 0;
    this.flashX = sat.x;
    this.flashY = sat.y;
    this.justBurst = true;
    this.addSmoke(sat.x, sat.y, this.reducedMotion ? 3 : 8, 0.75, 0.62);
  }

  private updateStars(dt: number): void {
    const live = this.isLive;
    const defaultDrag = Math.exp(-TEXT_DRAG * dt);
    const defaultTravel = (1 - defaultDrag) / TEXT_DRAG;
    const sphereDecay = Math.exp(-SPHERE_DRAG * dt);
    const sphereTravel = (1 - sphereDecay) / SPHERE_DRAG;
    const crownDrag = Math.exp(-1.65 * dt);
    const smokeShare = this.ambient
      ? AMBIENT_SMOKE.trailShare
      : this.spec?.liveFx
        ? 0.018
        : live ? 0.44 : 0.16;
    let alive = 0;
    for (let i = 0; i < this.stars.length; i += 1) {
      const star = this.stars[i];
      if (!star.active) continue;
      star.age += dt;
      if (star.age >= star.life) {
        star.active = false;
        if (
          !star.path &&
          star.kind !== 'crackle' &&
          star.seed < 0.045 &&
          this.sparks.length < 760
        ) {
          this.addSpark(
            star.x,
            star.y,
            star.z,
            (this.rng() - 0.5) * 0.16,
            -0.1 - this.rng() * 0.22,
            (this.rng() - 0.5) * 0.1,
            0.5 + this.rng() * 0.5,
            0.009 + this.rng() * 0.006,
            star.rgb,
            2.2 + this.rng() * 1.2,
            0.02,
          );
        }
        continue;
      }
      if (this.ambient || this.spec?.blessing) this.stars[alive++] = star;
      if (star.path) {
        this.updateLightPoint(star, star.path);
        continue;
      }
      if (star.spherical) {
        // Solve linear drag on all three axes, with gravity only on Y.
        const drag = star.sphereDrag ?? SPHERE_DRAG;
        const decay = star.sphereDrag === undefined ? sphereDecay : Math.exp(-drag * dt);
        const travel = star.sphereDrag === undefined ? sphereTravel : (1 - decay) / drag;
        const fall = -GRAVITY * star.gravity / drag;
        star.x += star.vx * travel;
        star.y += fall * dt + (star.vy - fall) * travel;
        star.z += star.vz * travel;
        star.vx *= decay;
        star.vy = fall + (star.vy - fall) * decay;
        star.vz *= decay;
      } else if (live && star.hold) {
        const drag = star.grain?.drag ?? defaultDrag;
        const travel = star.grain?.travel ?? defaultTravel;
        const drift = star.grain
          ? smoothstep(TARGET_TIME, TARGET_TIME + 0.85, star.age) * Math.min(1, 2.6 / star.life)
          : (this.spec?.blessing ? 0.42 : 1) * smoothstep(TARGET_TIME - 0.1, TARGET_TIME + 0.95, star.age);
        const wind = drift * (0.22 + 0.56 * (star.seed - 0.5));
        const fall = (star.grain?.fall ?? TERMINAL_VY) - drift * (0.08 + 0.95 * ((star.seed * 13.7) % 1));
        star.x += wind * dt + (star.vx - wind) * travel;
        star.y += fall * dt + (star.vy - fall) * travel;
        star.vx = wind + (star.vx - wind) * drag;
        star.vy = fall + (star.vy - fall) * drag;
      } else {
        if (!star.settled && star.hold && star.age >= TARGET_TIME) {
          star.vx *= 0.08;
          star.vy *= 0.08;
          star.settled = true;
        }
        if (live) {
          star.vx *= crownDrag;
          star.vy *= crownDrag;
          star.vz *= crownDrag;
        }
        [star.x, star.y, star.vx, star.vy] = rk4Step(
          star.x, star.y, star.vx, star.vy, dt, star.settled ? 0.12 : star.gravity,
        );
        star.z += star.vz * dt;
        star.vz *= 1 - dt * 0.32;
      }
      star.intensity = star.baseIntensity * this.starFade(star);
      if (star.grain) {
        // The hot primer burns off before the coloured composition catches.
        const heat = 1 - smoothstep(0.26, 0.68, star.age);
        const [r, g, b] = star.grain.color;
        star.rgb[0] = r + heat * (1 - r);
        star.rgb[1] = g + heat * (0.62 - g);
        star.rgb[2] = b + heat * (0.24 - b);
        if (!this.reducedMotion && star.seed < 0.006 && star.age < 0.68) this.shedSmoke(star);
      } else if (star.coolBlue) {
        const blue = smoothstep(0.2, 0.86, star.age);
        star.rgb[0] = 1 - 0.86 * blue;
        star.rgb[1] = 0.9 - 0.41 * blue;
        star.rgb[2] = 0.65 + 0.35 * blue;
      } else if (star.cooling) {
        const { at, rgb, initial } = star.cooling;
        const blend = smoothstep(at, at + 0.66, star.age);
        for (let channel = 0; channel < 3; channel++) {
          star.rgb[channel] = initial[channel] + (rgb[channel] - initial[channel]) * blend;
        }
      }

      if (!this.reducedMotion && !star.hold && star.age < 0.82 && star.seed < smokeShare) {
        this.shedSmoke(star);
      }
      if (star.spherical) {
        // Spend the ember budget on the long-burning trails, not the red heads.
        star.shedTimer -= dt;
        if (!this.reducedMotion && this.sparks.length < 1800 && star.kind !== 'botan' && star.shedTimer <= 0 && star.age < star.life * 0.87) {
          const willow = star.kind === 'willow';
          star.shedTimer = star.coolBlue ? 0.23 : star.emberRgb ? 0.14 + 0.18 * star.seed
            : (willow ? 0.032 : 0.066) + this.rng() * 0.036;
          this.addSpark(star.x, star.y, star.z, star.vx * 0.08, star.vy * 0.12, star.vz * 0.08,
            (willow ? 0.55 : 0.29) + this.rng() * 0.22, 0.019 + this.rng() * 0.014,
            star.emberRgb || star.coolBlue ? [...star.rgb] : [1, 0.43 + this.rng() * 0.2, 0.09],
            star.intensity * (0.38 + this.rng() * 0.55), 0.033, 0.12);
        }
      } else if (live && !star.hold && !this.reducedMotion) {
        // Record real positions along each arc. Shed sparks lose momentum
        // quickly, so the tail follows the turn and keeps falling on its own.
        star.shedTimer -= dt;
        if (star.shedTimer <= 0 && star.age < star.life * 0.82) {
          const shellScale = this.spec?.liveFx ? 1.6 : 1;
          star.shedTimer = (0.009 + this.rng() * 0.017 + star.age * 0.017) * (this.ambient ? 1.7 : shellScale);
          const emberRgb: [number, number, number] = this.ambient || this.spec?.liveFx
            ? [star.rgb[0], star.rgb[1], star.rgb[2]]
            : [1, 0.45 + this.rng() * 0.26, 0.12];
          this.addSpark(star.x, star.y, star.z,
            star.vx * 0.12 + (this.rng() - 0.5) * 0.15,
            star.vy * 0.19, star.vz * 0.1, (this.spec?.blessing && star.kind === 'willow' ? 0.48 : 0.18) + this.rng() * 0.36,
            0.012 + this.rng() * 0.014, emberRgb,
            star.intensity * (0.22 + this.rng() * 0.35), 0.014, 0.075);
        }
      } else if (live && star.hold) {
        // Let the longer trails shed embers even when the lettering is scaled down.
        const sheds = star.grain ? star.trail > 0.14 : star.size > 0.055;
        star.shedTimer -= dt;
        if (!this.reducedMotion && sheds && star.intensity > 0.42 &&
            star.shedTimer <= 0 && this.sparks.length < 1680) {
          star.shedTimer = 0.075 + this.rng() * 0.16;
          this.addSpark(star.x, star.y, star.z,
            star.vx * 0.16 + (this.rng() - 0.5) * 0.19, star.vy * 0.14, 0,
            0.14 + this.rng() * 0.18, 0.013 + this.rng() * 0.01,
            star.grain ? [1, 0.52, 0.16] : star.rgb,
            star.intensity * (star.grain ? 1.5 : 0.66), 0.028, 0.12);
        }
      } else if (star.seed < 0.08 && this.sparks.length < 780) {
        star.shedTimer -= dt;
        if (star.shedTimer <= 0 && star.age < star.life * 0.85) {
          star.shedTimer = 0.2 + star.seed * 3.2;
          this.addSpark(
            star.x,
            star.y,
            star.z,
            star.vx * 0.22 + (this.rng() - 0.5) * 0.28,
            star.vy * 0.18 - (0.08 + this.rng() * 0.3),
            star.vz * 0.25 + (this.rng() - 0.5) * 0.12,
            0.35 + this.rng() * 0.45,
            0.008 + this.rng() * 0.006,
            star.rgb,
            1.8 + this.rng() * 1.4,
            0.018,
          );
        }
      }

      if (
        star.kind === 'crackle' &&
        !star.spawned &&
        star.age > star.life * 0.6 &&
        star.seed < 0.05 &&
        this.sparks.length < 520
      ) {
        star.spawned = true;
        const count = this.reducedMotion ? 1 : 2;
        for (let s = 0; s < count; s += 1) {
          this.addSpark(
            star.x,
            star.y,
            star.z,
            (this.rng() - 0.5) * 2.2,
            (this.rng() - 0.5) * 2.2,
            (this.rng() - 0.5) * 0.4,
            0.35 + this.rng() * 0.5,
            0.012 + this.rng() * 0.008,
            star.rgb,
            3.4,
            0.025,
          );
        }
      }
    }
    if (this.ambient || this.spec?.blessing) this.stars.length = alive;
    this.starIndex += dt;
  }

  private updateLightPoint(star: FireworkStar, path: NonNullable<StarSpec['path']>): void {
    let position = path[0];
    star.x = position.x;
    star.y = position.y;
    for (let i = 1; i < path.length; i++) {
      const next = path[i];
      if (star.age < next.at) {
        const t = this.reducedMotion ? Number(star.age >= (position.at + next.at) / 2)
          : smoothstep(position.at, next.at, star.age);
        star.x = position.x + (next.x - position.x) * t;
        star.y = position.y + (next.y - position.y) * t;
        break;
      }
      position = next;
      star.x = position.x;
      star.y = position.y;
    }
    const on = smoothstep(0, 0.32, star.age);
    const off = 1 - smoothstep(star.life - 0.75, star.life, star.age);
    star.intensity = star.baseIntensity * on * off;
  }

  private starFade(star: FireworkStar): number {
    const t = star.age / star.life;
    if (star.spherical) {
      const ignition = smoothstep(0, 0.16 + 0.12 * star.seed, star.age);
      const cooling = Math.exp(-0.58 * t);
      return ignition * cooling * (1 - smoothstep(0.56 + 0.2 * star.seed, 1, t));
    }
    let fade = 1;
    if (star.grain) {
      // A few tracers light at the break. The rest ignite in flight.
      const tracer = star.trail > 0.195;
      const onset = (tracer ? 0.02 : 0.38 + 0.38 * ((star.seed * 37) % 1)) * Math.min(1, star.life / 2);
      fade = smoothstep(onset, onset + (tracer ? 0.08 : 0.17), star.age);
      const pulse = Math.sin(star.age * 12 + 153 * star.seed);
      fade *= (tracer ? 1.06 : 0.61) * (0.85 + 0.35 * pulse);
    } else if (this.spec?.burstY !== undefined && star.hold && star.life > 0.5) {
      const onset = this.spec.centers ? 0.08 + 0.32 * star.seed : 0.18 + 0.48 * star.seed;
      fade = smoothstep(onset, onset + 0.32, star.age);
      const burn = Math.sin(star.seed * 159 + star.age * (4 + star.seed * 5));
      fade *= (0.86 + 0.31 * burn) * Math.exp(-0.36 * Math.max(0, star.age - TARGET_TIME));
    } else if (this.spec?.liveFx && star.hold && star.life > 0.5) {
      // Let the launch sparks separate before lighting a dense staged outline.
      fade = smoothstep(0.05, 0.32 + 0.2 * star.seed, star.age);
    } else if (star.age < 0.045) fade = star.age / 0.045;
    fade *= 1 - smoothstep(0.58 + star.seed * 0.15, 1, t);
    if (star.kind === 'crackle') {
      fade *= 0.82 + 0.18 * Math.sin(star.age * 58 + star.seed * 20) ** 2;
    } else if (star.kind === 'willow') {
      fade *= 0.88 + 0.12 * Math.sin(star.age * 8 + star.seed * 11);
    }
    return Math.max(0, fade);
  }

  private addSpark(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    rgb: [number, number, number],
    intensity: number,
    trail: number,
    gravity = 1,
  ): void {
    if (this.sparks.length >= 1800) return;
    this.sparks.push({
      gravity,
      x,
      y,
      z,
      vx,
      vy,
      vz,
      age: 0,
      life,
      size,
      intensity,
      trail,
      rgb,
      active: true,
    });
  }

  private updateSparks(dt: number): void {
    let kept = 0;
    for (const spark of this.sparks) {
      if (!spark.active) continue;
      spark.age += dt;
      if (spark.age >= spark.life) {
        spark.active = false;
        continue;
      }
      [spark.x, spark.y, spark.vx, spark.vy] = rk4Step(
        spark.x,
        spark.y,
        spark.vx,
        spark.vy,
        dt,
        spark.gravity,
      );
      this.sparks[kept++] = spark;
      spark.z += spark.vz * dt;
      spark.intensity *= Math.exp(-dt * (0.7 + 9 * (spark.age / spark.life) ** 3));
    }
    this.sparks.length = kept;
  }

  private updateSmoke(dt: number): void {
    let kept = 0;
    const drag = Math.exp(-dt * 1.42);
    const growthScale = this.ambient ? AMBIENT_SMOKE.size : 1;
    for (const puff of this.smoke) {
      puff.age += dt;
      if (puff.age >= puff.life) continue;
      this.smoke[kept++] = puff;
      const t = puff.age / puff.life;
      const wind = 0.36 + 0.16 * Math.sin(puff.y * 0.9 + puff.z * 1.2);
      const eddy = puff.phase + puff.age * 1.25;
      puff.x += (puff.vx + wind + 0.13 * Math.sin(eddy)) * dt;
      puff.y += (puff.vy + 0.17 + 0.08 * Math.cos(eddy)) * dt;
      puff.z += puff.vz * dt;
      puff.vx *= drag;
      puff.vy *= drag;
      puff.vz *= drag;
      puff.size += dt * (puff.wisp ? 0.22 : 0.68) * Math.exp(-puff.age * 0.3) * growthScale;
      puff.rotation += puff.rotationSpeed * Math.exp(-puff.age * 0.8) * dt;
      const dilution = 1 + puff.age * (0.42 + 0.16 * puff.age);
      puff.opacity =
        puff.baseOpacity *
        smoothstep(0, 0.12, puff.age) *
        (1 - smoothstep(0.53, 1, t)) / dilution;
    }
    this.smoke.length = kept;
  }

  private updateCamera(): void {
    const spec = this.spec;
    if (!spec) return;
    const t = this.time;
    const intro = smoothstep(0, spec.burstTime + 0.25, t);
    const settle = smoothstep(spec.burstTime, spec.burstTime + 2.2, t);
    this.cameraZ = this.launchCameraZ + (BURST_CAMERA_Z - this.launchCameraZ) * intro - settle * CAMERA_SETTLE;

    if (this.reducedMotion) {
      this.shakeX = 0;
      this.shakeY = 0;
      return;
    }
    const shake = this.flash * 0.018;
    this.shakeX = Math.sin(t * 73.0) * shake;
    this.shakeY = Math.cos(t * 61.0) * shake * 0.7;
  }

  get progress(): number {
    return this.spec ? Math.min(1, this.time / this.spec.duration) : 0;
  }

  get isFinished(): boolean {
    return this.time >= (this.spec?.duration ?? SHOW_DURATION) - 0.8;
  }

  get targetVisible(): boolean {
    return this.time >= (this.spec?.burstTime ?? BURST_TIME) + TARGET_TIME - 0.08;
  }
}
