import { DRAG, GRAVITY, TARGET_TIME } from './types';

export interface Vec2 {
  x: number;
  y: number;
}

const DT = 1 / 120;
const MAX_SPEED = 34;

function acceleration(vx: number, vy: number, gravityScale: number): Vec2 {
  const speed = Math.hypot(vx, vy);
  return {
    x: -DRAG * speed * vx,
    y: -GRAVITY * gravityScale - DRAG * speed * vy,
  };
}

export function rk4Step(
  x: number,
  y: number,
  vx: number,
  vy: number,
  dt: number,
  gravityScale = 1,
): [number, number, number, number] {
  const a1 = acceleration(vx, vy, gravityScale);
  const k1x = vx;
  const k1y = vy;
  const k1vx = a1.x;
  const k1vy = a1.y;

  const vx2 = vx + k1vx * dt * 0.5;
  const vy2 = vy + k1vy * dt * 0.5;
  const a2 = acceleration(vx2, vy2, gravityScale);
  const k2x = vx2;
  const k2y = vy2;
  const k2vx = a2.x;
  const k2vy = a2.y;

  const vx3 = vx + k2vx * dt * 0.5;
  const vy3 = vy + k2vy * dt * 0.5;
  const a3 = acceleration(vx3, vy3, gravityScale);
  const k3x = vx3;
  const k3y = vy3;
  const k3vx = a3.x;
  const k3vy = a3.y;

  const vx4 = vx + k3vx * dt;
  const vy4 = vy + k3vy * dt;
  const a4 = acceleration(vx4, vy4, gravityScale);
  const k4x = vx4;
  const k4y = vy4;
  const k4vx = a4.x;
  const k4vy = a4.y;

  return [
    x + (dt / 6) * (k1x + 2 * k2x + 2 * k3x + k4x),
    y + (dt / 6) * (k1y + 2 * k2y + 2 * k3y + k4y),
    vx + (dt / 6) * (k1vx + 2 * k2vx + 2 * k3vx + k4vx),
    vy + (dt / 6) * (k1vy + 2 * k2vy + 2 * k3vy + k4vy),
  ];
}

function simulateAt(
  vx: number,
  vy: number,
  seconds: number,
): { x: number; y: number } {
  let x = 0;
  let y = 0;
  let cvx = vx;
  let cvy = vy;
  const steps = Math.max(1, Math.ceil(seconds / DT));
  const dt = seconds / steps;
  for (let i = 0; i < steps; i += 1) {
    [x, y, cvx, cvy] = rk4Step(x, y, cvx, cvy, dt);
  }
  return { x, y };
}

/**
 * Shooting solver: find the initial velocity that puts a star at the target
 * position exactly TARGET_TIME seconds after the burst. The runtime uses the
 * same RK4 integrator, so the drawing stays coherent.
 */
export function solveInitialVelocity(tx: number, ty: number): Vec2 {
  const T = TARGET_TIME;
  let vx = tx / T;
  let vy = ty / T + 0.5 * GRAVITY * T;

  for (let i = 0; i < 5; i += 1) {
    const result = simulateAt(vx, vy, T);
    const ex = tx - result.x;
    const ey = ty - result.y;
    vx += (ex / T) * 0.92;
    vy += (ey / T) * 0.92;

    const speed = Math.hypot(vx, vy);
    if (speed > MAX_SPEED) {
      vx *= MAX_SPEED / speed;
      vy *= MAX_SPEED / speed;
    }
    if (Math.hypot(ex, ey) < 0.006) break;
  }

  return { x: vx, y: vy };
}

// Linear drag gives the text a fast initial expansion and a smooth transition
// to terminal descent, without ever snapping velocity to zero at TARGET_TIME.
export const TEXT_DRAG = 2.55;
export const TERMINAL_VY = -0.74;
// At terminal velocity, drag balances the same gravity for every grain.
export function textDrag(fall: number): number {
  return TEXT_DRAG * TERMINAL_VY / fall;
}

export function textVelocity(x: number, y: number, fall = TERMINAL_VY): Vec2 {
  const drag = textDrag(fall);
  const distancePerSpeed = -Math.expm1(-drag * TARGET_TIME) / drag;
  return {
    x: x / distancePerSpeed,
    y: (y - fall * TARGET_TIME) / distancePerSpeed + fall,
  };
}
