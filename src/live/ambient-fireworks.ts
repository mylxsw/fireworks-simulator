import { PALETTE } from '../firework/types';

const TWO_PI = Math.PI * 2;
const BURST_STYLES = [
  { count: 38, spread: 0.72, trail: 0.12, fall: 0.28 },
  { count: 31, spread: 0.14, trail: 0.09, fall: 0.18 },
  { count: 34, spread: 0.48, trail: 0.25, fall: 0.76 },
] as const;

interface Ember {
  dx: number;
  dy: number;
  life: number;
}

interface Burst {
  x: number;
  y: number;
  born: number;
  radius: number;
  color: string;
  trail: number;
  fall: number;
  embers: Ember[];
}

export class AmbientFireworks {
  private context: CanvasRenderingContext2D | null = null;
  private frame = 0;
  private lastFrame = 0;
  private nextBurst = 0;
  private slot = 0;
  private bursts: Burst[] = [];

  constructor(private canvas: HTMLCanvasElement, private reducedMotion: boolean) {}

  setActive(active: boolean): void {
    if (active === Boolean(this.frame)) return;
    if (!active) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.bursts = [];
      this.canvas.hidden = true;
      return;
    }

    this.context ??= this.canvas.getContext('2d');
    if (!this.context) return;
    this.canvas.hidden = false;
    this.lastFrame = 0;
    this.nextBurst = 0;
    this.slot = Math.floor(Math.random() * 20);
    this.frame = requestAnimationFrame(this.tick);
  }

  private tick = (now: number): void => {
    this.frame = requestAnimationFrame(this.tick);
    if (this.lastFrame && now - this.lastFrame < 1000 / 30 - 0.5) return;
    this.lastFrame = now;

    const ctx = this.context!;
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (!width || !height) return;
    const scale = Math.min(window.devicePixelRatio || 1, 1920 / Math.max(width, height));
    const pixelWidth = Math.max(1, Math.round(scale * width));
    const pixelHeight = Math.max(1, Math.round(scale * height));
    if (this.canvas.width !== pixelWidth || this.canvas.height !== pixelHeight) {
      this.canvas.width = pixelWidth;
      this.canvas.height = pixelHeight;
    }
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'lighter';

    const isWide = width > height;
    if (!this.nextBurst && !this.reducedMotion) {
      this.spawn(now - 650, isWide);
      this.spawn(now - 420, isWide);
      this.spawn(now - 180, isWide);
    }
    if (now >= this.nextBurst) {
      this.spawn(now, isWide);
      this.nextBurst = now + (this.reducedMotion ? 530 : isWide ? 85 : 110) + Math.random() * 95;
    }
    this.bursts = this.bursts.filter(burst => now - burst.born < 1850);

    for (const burst of this.bursts) {
      const x = burst.x * width;
      const y = burst.y * height;
      const radius = burst.radius * Math.min(width, height);
      const age = (now - burst.born) / 1000;
      const distance = radius * (1 - Math.exp(-age * 3.1));
      const fall = age * age * radius * burst.fall;
      ctx.strokeStyle = burst.color;
      ctx.lineCap = 'round';
      if (!this.reducedMotion && age < 0.2) {
        const glowRadius = Math.max(4, radius * 0.35);
        const glow = ctx.createRadialGradient(x, y, 0, x, y, glowRadius);
        glow.addColorStop(0, burst.color);
        glow.addColorStop(1, 'transparent');
        ctx.globalAlpha = 0.6 * (1 - age / 0.2);
        ctx.fillStyle = glow;
        ctx.fillRect(x - glowRadius, y - glowRadius, glowRadius * 2, glowRadius * 2);
      }
      ctx.fillStyle = '#fff5dc';
      for (const ember of burst.embers) {
        const remaining = 1 - age / ember.life;
        if (remaining <= 0) continue;
        const headX = x + ember.dx * distance;
        const headY = y + ember.dy * distance + fall;
        const tail = radius * burst.trail * Math.exp(-age * 1.3);
        const brightness = Math.min(1, age * 18) * Math.sqrt(remaining);
        ctx.beginPath();
        ctx.moveTo(headX - ember.dx * tail, headY - ember.dy * tail - fall * 0.17);
        ctx.lineTo(headX, headY + 0.1);
        ctx.globalAlpha = 0.26 * brightness;
        ctx.lineWidth = 4.5;
        ctx.stroke();
        ctx.globalAlpha = brightness;
        ctx.lineWidth = 1.7;
        ctx.stroke();
        ctx.globalAlpha = brightness * 0.8 / (1 + age * 2.4);
        ctx.fillRect(headX - 0.7, headY - 0.7, 1.4, 1.4);
      }
    }
  };

  private spawn(born: number, isWide: boolean): void {
    // Step through the whole frame so bursts do not pile up behind the title.
    const columns = isWide ? 6 : 4;
    this.slot = (this.slot + 7) % (columns * 5);
    const style = BURST_STYLES[Math.floor(Math.random() * BURST_STYLES.length)];
    const angle = Math.random() * TWO_PI;
    const count = this.reducedMotion ? Math.ceil(style.count * 0.6) : style.count;
    this.bursts.push({
      x: 0.045 + 0.91 * (this.slot % columns + 0.24 + Math.random() * 0.52) / columns,
      y: 0.085 + 0.78 * (Math.floor(this.slot / columns) + 0.2 + Math.random() * 0.6) / 5,
      born,
      radius: 0.03 + Math.random() * 0.047,
      color: PALETTE[Math.floor(Math.random() * PALETTE.length)].hex,
      trail: style.trail,
      fall: style.fall,
      embers: Array.from({ length: count }, (_, i) => {
        const direction = angle + TWO_PI * (i + Math.random() * 0.55) / count;
        const speed = 1 - Math.random() * style.spread;
        return { dx: Math.cos(direction) * speed, dy: Math.sin(direction) * speed, life: 0.78 + Math.random() * 1.07 };
      }),
    });
  }
}
