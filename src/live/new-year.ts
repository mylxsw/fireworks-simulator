export interface Festival {
  id: string;
  start: number;
  zero: number;
  end: number;
  target: number;
  count: number;
  opening: string;
  invitation: string;
  title: string;
  subtitle: string;
  ending: string;
  year: boolean;
  closing: string;
  crowd: boolean;
  duration: number;
  people: { user: string; text: string }[] | null;
}

const gold = '#ffb449';
const ivory = '#fff1c1';
const red = '#ff4259';
const colors = ['#60bdff', '#86f7ec', '#b092ff', '#ff85d2', red, gold, ivory];
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const random = (i: number) => {
  const v = Math.sin(i * 175.61 + 13.7) * 15264.31;
  return v - Math.floor(v);
};

// Every frame is evaluated at server time. There is no particle backlog to
// simulate after a suspended tab, a dropped frame or a late join.
export class NewYearScene {
  readonly canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d')!;
  private sprites = new Map<string, HTMLCanvasElement>();
  private scale = 1;
  private sea = .75;
  private quality = 1;
  private last = 0;
  private slow = 0;
  private beat = '';
  private time = 0;
  private w = 0;
  private h = 0;

  constructor(private sound: (level: number, note?: number) => void) {
    this.canvas.className = 'new-year';
  }

  private sprite(color: string) {
    let star = this.sprites.get(color);
    if (!star) {
      star = document.createElement('canvas');
      star.width = star.height = 40;
      const c = star.getContext('2d')!;
      const g = c.createRadialGradient(20, 20, 0, 20, 20, 20);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(.14, color);
      g.addColorStop(.34, color + '68');
      g.addColorStop(1, color + '00');
      c.fillStyle = g;
      c.fillRect(0, 0, 40, 40);
      this.sprites.set(color, star);
    }
    return star;
  }

  private shell(at: number, u: number, v: number, radius: number, color: string, life = 2, willow = false) {
    const t = this.time - at;
    const hero = radius > .27;
    const flight = hero ? 1 : .42;
    if (t < -flight || t >= life) return;
    const c = this.ctx, s = this.scale, x = this.w * u, y = this.h * v, r = radius * s;
    const seed = Math.round((u + v + at) * 1000);
    const star = this.sprite(color);
    const size = s * (hero ? .013 : .011);
    if (t < 0) {
      for (let i = 0; i < 14; i++) {
        const p = clamp((-t + i * .008) / flight);
        c.globalAlpha = (1 - i / 14) * .88;
        c.drawImage(this.sprite(gold), x - size / 2 + (u - .5) * s * -.15 * p,
          y + (this.sea * this.h - y) * p ** 1.45 - size / 2, size, size);
      }
      return;
    }
    const age = t / life;
    const bloom = r * (1.1 + 1.5 * age);
    const flash = Math.exp(-t * 7);
    c.globalAlpha = (hero ? .35 : .17) * (flash + .26 * (1 - age));
    c.drawImage(star, x - bloom, y - bloom, bloom * 2, bloom * 2);
    c.fillStyle = color;
    for (let j = 0; j < (hero ? 65 : 9); j++) {
      const p = random(j + seed);
      c.globalAlpha = (1 - age) * (.25 + .4 * flash) * (1 - p) * random(j * 2);
      const width = r * (.02 + p * .15) * random(j + seed + 3);
      c.fillRect(x + r * (random(j + 3) - .5) * (.1 + p * .55) + Math.sin(t * 6 + j) * width,
        this.h * (this.sea + (1 - this.sea) * p), width, s * .002);
    }
    const n = Math.round((hero ? 640 : radius > .14 ? 160 : 62) * this.quality);
    // Let the crown surround the first word burst without bleaching its core.
    const gain = hero && at === 0 ? .36 + .64 * clamp(t - .65) : 1;
    const speed = willow ? 1.55 : hero ? 1.95 : 2.48;
    const drag = 1 - Math.exp(-t * speed);
    const tail = drag - (1 - Math.exp(-Math.max(0, t - (willow ? .72 : hero ? .44 : .28)) * speed));
    if (hero) {
      for (let i = 0; i < 13; i++) {
        const a = i * 2.4;
        const width = r * (.5 + random(i));
        c.globalAlpha = (1 - age) * (.065 + .07 * flash);
        c.drawImage(star, x + Math.cos(a) * r * drag * .72 - width / 2,
          y + Math.sin(a) * r * drag * .65 - width / 2 - t * s * .018, width, width);
      }
    }
    c.beginPath();
    for (let i = 0; i < n; i++) {
      const k = i + seed;
      const fade = clamp((.62 + random(k + 718) * .38 - age) * 4);
      if (!fade) continue;
      const z = random(k) * 2 - 1;
      const a = random(k + 147) * Math.PI * 2;
      const length = r * Math.sqrt(1 - z * z) * (.86 + .19 * random(k + 31)) / (1 - z * .19);
      const dx = Math.cos(a) * length, dy = Math.sin(a) * length;
      const fall = r * (willow ? .94 : .38) * age * age;
      const px = x + dx * drag, py = y + dy * drag + fall;
      const d = size * (.66 + .44 * z + random(k + 53) * .54);
      c.globalAlpha = gain * fade * (.76 + .23 * Math.sin(k + t * 14));
      c.drawImage(star, px - d / 2, py - d / 2, d, d);
      c.moveTo(px, py);
      const trail = tail * (.45 + .53 * random(k + 28));
      c.quadraticCurveTo(px - dx * trail * .28, py - dy * trail * .28 - fall * .3,
        px - dx * trail, py - dy * trail - fall * (willow ? .44 : .2));
      if (willow && i % 2 === 0) {
        c.globalAlpha *= .62;
        const fraction = random(k + 98) * .7;
        c.drawImage(star, px - dx * trail * fraction, py - (dy * trail + fall * .34) * fraction, d * .52, d * .52);
      }
    }
    c.globalAlpha = gain * (willow ? .64 : .52) * (1 - age);
    c.strokeStyle = color;
    c.lineWidth = s * (hero ? .00135 : .0009);
    c.stroke();
  }

  // The mask only supplies destinations. Never composite it onto the live canvas.
  private patterns = new Map<string, { width: number; sparks: number[] }>();

  private pattern(text: string, density: number) {
    const key = density + '/' + text;
    const cached = this.patterns.get(key);
    if (cached) return cached;
    const mask = document.createElement('canvas');
    const brush = mask.getContext('2d', { willReadFrequently: true })!;
    const font = (density >= 32 ? '500 ' : '700 ') + density * 3 + 'px "PingFang SC","Noto Sans CJK SC",sans-serif';
    brush.font = font;
    const width = brush.measureText(text).width / 3;
    mask.width = Math.ceil(width + 2) * 3;
    mask.height = density * 4;
    brush.font = font;
    brush.textAlign = 'center';
    brush.textBaseline = 'middle';
    brush.fillText(text, mask.width / 2, mask.height / 2);
    const pixels = brush.getImageData(0, 0, mask.width, mask.height).data;
    const sparks: number[] = [];
    for (let y = 1; y < mask.height; y += 3) {
      for (let x = 1; x < mask.width; x += 3) {
        const k = y * mask.width + x;
        if (pixels[k * 4 + 3] < 90) continue;
        const direction = random(k) * Math.PI * 2;
        sparks.push((x - mask.width / 2) / 3 + (random(k + 1) - .5) * .88,
          (y - mask.height / 2) / 3 + (random(k + 2) - .5) * .88,
          Math.cos(direction), Math.sin(direction), random(k + 3));
      }
    }
    const result = { width, sparks };
    this.patterns.set(key, result);
    return result;
  }

  private wordBurst(text: string, x: number, y: number, size: number, width: number,
    age: number, life: number, tint = gold, originY = y) {
    if (age < 0 || age >= life) return;
    const large = size > .12;
    const density = size > .3 ? 54 : large ? 37 : size > .06 ? 26 : 20;
    const { width: span, sparks } = this.pattern(text, density);
    const step = Math.min(size * this.scale / density, width * this.w / span);
    const c = this.ctx, cx = x * this.w, cy = originY * this.h;
    const glow = this.sprite(tint), hot = this.sprite(ivory);
    const radius = step * density;
    const d = Math.max(2.5, step * (large ? 2.12 : 2.95));
    const p = age / life;
    const flash = radius * (.48 + p);
    c.globalAlpha = .78 * Math.exp(-p * 16);
    c.drawImage(glow, cx - flash, cy - flash, flash * 2, flash * 2);

    // Solve linear drag at the current time and at the tail's birth time.
    // The mask determines launch velocities only. No star stops at a target.
    const drag = Math.max(5.4, life * 2.85);
    const travel = (t: number) => -Math.expm1(-drag * t);
    const peak = travel(.46);
    const reach = travel(p) / peak;
    const drop = p - travel(p) / drag;
    const lift = .46 - peak / drag;
    const lag = Math.min(.14, .19 / life);
    const past = Math.max(0, p - lag);
    const oldReach = travel(past) / peak;
    const oldDrop = past - travel(past) / drag;
    const gravity = radius * (size > .3 ? .3 : .5);
    const drift = Math.max(0, p - .53) ** 2 * radius;
    const tailDrift = Math.max(0, past - .53) ** 2 * radius;
    // Fast-burning grains shed their initial momentum earlier. Both groups
    // cross the readable shape in flight, without scaling a miniature glyph.
    const fastDrag = drag * 2.35;
    const fastPeak = -Math.expm1(-fastDrag * .46);
    const spread = -Math.expm1(-fastDrag * p) / fastPeak - reach;
    const oldSpread = -Math.expm1(-fastDrag * past) / fastPeak - oldReach;
    const ignition = clamp(p * 9);
    const trailStep = this.quality < 1 ? 4 : 2;
    c.beginPath();
    for (let i = 0; i < sparks.length; i += 5) {
      const seed = sparks[i + 4];
      const nx = sparks[i + 2], ny = sparks[i + 3];
      const burn = .72 + seed * .28;
      if (p >= burn) continue;
      const fade = clamp((burn - p) * 5);
      const dx = sparks[i] * step;
      const dy = sparks[i + 1] * step + (y - originY) * this.h - gravity * lift;
      const fall = gravity * (1 + ny * .047 + (seed - .5) * .088);
      const wind = radius * (.046 + nx * .031);
      const grain = (seed * 31) % 1;
      const distance = reach + grain * spread;
      const px = cx + dx * distance + wind * drop + drift * nx * .86;
      const py = cy + dy * distance + fall * drop + drift * (.83 + ny * .76);
      const flicker = Math.sin(age * (18 + seed * 14) + seed * 79);
      const diameter = d * (.73 + seed * .49 + .11 * flicker);
      c.globalAlpha = clamp((p - grain * .09) * 12) * fade * (.83 + .17 * flicker);
      c.drawImage(seed > .65 ? hot : glow, px - diameter / 2, py - diameter / 2, diameter, diameter);

      if (i % trailStep !== 0) continue;
      const oldDistance = oldReach + grain * oldSpread;
      const tx = cx + dx * oldDistance + wind * oldDrop + tailDrift * nx * .86;
      const ty = cy + dy * oldDistance + fall * oldDrop + tailDrift * (.83 + ny * .76);
      const length = (.35 + .65 * seed) * fade;
      c.moveTo(px, py);
      c.lineTo(px + (tx - px) * length, py + (ty - py) * length);
      if (large && seed > .53) {
        // Cooling fragments leave the parent trajectory and fall behind it.
        const f = (p * 4 + seed * 11) % 1;
        const dust = diameter * .55;
        c.globalAlpha *= (1 - f) * .82;
        c.drawImage(glow, px + (tx - px) * f + nx * step * f - dust / 2,
          py + (ty - py) * f + step * 3 * f * f - dust / 2, dust, dust);
      }
    }
    c.lineWidth = Math.max(.55, step * .16);
    c.strokeStyle = tint;
    c.globalAlpha = ignition * (.12 + .32 * reach) * clamp((1 - p) * 3);
    c.stroke();
  }

  private chorus(event: Festival) {
    const people = event.people ?? [];
    const n = people.length;
    const duration = event.duration;
    const portrait = this.w < this.h;
    const featured = Math.ceil(n * .15);
    const medium = Math.ceil(n * .5) - featured;
    // Sparse audiences get unlabelled side salvos, never synthetic names.
    if (n < 18) {
      for (let j = 0; j < duration * 2; j++) {
        this.shell(9 + j * .5, j % 2 ? .15 : .85, .15 + random(j) * .4, .13, colors[j % 7]);
      }
    }
    const bursts: Array<() => void> = [];
    for (let i = 0; i < n; i++) {
      const near = i < featured;
      const mid = !near && i < featured + medium;
      const index = near ? i : i - featured;
      const lanes = near ? 4 : portrait ? 4 : 6;
      const lane = (index * 5) % lanes;
      const group = near ? featured : medium;
      const spacing = duration / Math.max(lanes, group);
      const hold = Math.min(near ? 2.75 : 1.45, spacing * lanes - .08);
      const at = near || mid
        ? 9 + index * spacing
        : 9 + (duration - 1) * (i - featured - medium) / (n - featured - medium);
      const elapsed = this.time - at;
      if (elapsed < -.45 || elapsed > 3) continue;
      const phase = (at - 9) / duration;
      const color = phase < .2 ? (i % 2 ? gold : ivory) : phase > .72 ? (i % 2 ? red : gold) : colors[i % colors.length];
      let x = .07 + .86 * ((i * .618 + .43) % 1), y = .09 + random(i) * .56;
      if (near) {
        x = n === 1 ? .5 : .248 + (lane % 2) * .5 + .06 * (random(i) - .5);
        y = n === 1 ? .39 : .225 + Math.floor(lane / 2) * .31 + (lane % 2) * .045;
      } else if (mid) {
        x = (Math.floor(lane / 2) + .5) / (lanes / 2) + (random(i) - .5) * .055;
        y = (lane % 2 ? .415 : .102) + (random(i + 1) - .5) * .045;
      }
      this.shell(at, x, y, near ? .206 : mid ? .124 : .082, color, near ? 2.6 : 1.6 + random(i + 17) * .65);
      if ((!near && !mid) || elapsed < 0 || elapsed > hold) continue;

      const { user, text } = people[i];
      bursts.push(() => {
        this.wordBurst(text, x, y, near ? (portrait ? .052 : .049) : .032,
          near ? .425 : 1.65 / lanes, elapsed, hold, color);
        if (near && user) this.wordBurst('@' + Array.from(user).slice(0, 9).join(''), x,
          y + .066 * this.scale / this.h, .029, .38, elapsed, hold, gold, y);
      });
    }
    for (const draw of bursts) draw();
  }

  draw(event: Festival, now: number, horizon: number) {
    const t = this.time = (now - event.zero) / 1000;
    if (this.last && now - this.last > 43 && ++this.slow >= 10) this.quality = .56;
    this.last = now;
    const ratio = Math.min(devicePixelRatio, 1.6, Math.sqrt(2200000 / (innerWidth * innerHeight)));
    const w = Math.round(innerWidth * ratio), h = Math.round(innerHeight * ratio);
    if (w !== this.w || h !== this.h) {
      this.canvas.width = this.w = w;
      this.canvas.height = this.h = h;
    }
    this.sea = 1 - horizon;
    this.scale = Math.min(w, h);
    const c = this.ctx;
    c.clearRect(0, 0, w, h);
    c.globalCompositeOperation = 'lighter';
    const count = event.count;
    const left = Math.ceil(-t);
    const finale = event.crowd ? 8 + event.duration : 5;
    const beat = Math.floor(t);
    const key = event.id + '/' + beat;
    if (key !== this.beat) {
      this.beat = key;
      if (t - beat < .25) {
        if (beat < 0 && beat >= -count) this.sound(beat < -1 ? .23 : 0, 392 * 2 ** ((count + beat) % 8 / 12));
        if (beat === 0 || beat === finale) this.sound(1);
        else if (beat === -count - 4 || beat === 2 || beat === 4 || (event.crowd && beat === 6)
          || beat === finale + 2 || (beat >= 9 && beat < finale)) this.sound(.48);
      }
    }
    const intro = t + count + 5;
    if (intro < 5) {
      this.shell(-count - 4, .5, .36, .22, gold, 2.5);
      this.wordBurst(event.opening, .5, .36, .09, .88, intro - 1, 4);
      this.wordBurst(event.invitation, .5, .49, .058, .76, intro - 1.3, 3.7, ivory, .36);
    }
    for (let i = Math.min(count, left + 2); i >= Math.max(2, left - 1); i--) {
      const color = i <= 3 ? gold : colors[Math.floor((count - i) / count * 5)];
      this.shell(-i, i % 2 ? .23 : .77, .22 + random(i) * .22, .17, color, 1.5);
      if (i <= 4) this.shell(-i + .12, i % 2 ? .77 : .23, .46, .14, red, 1.4);
    }
    for (let i = Math.min(count, left); i >= Math.max(1, left - 1); i--) {
      const tint = i <= 3 ? gold : colors[Math.floor((count - i) / count * 5)];
      this.shell(-i, .5, .39, .095, tint, .42);
      this.wordBurst(String(i), .5, .39, i <= 3 ? .46 : .39, .7, t + i, 1, tint);
    }
    this.shell(0, .5, .345, .34, gold, 3.45);
    for (const x of [.18, .82]) {
      this.shell(.28, x, .44, .18, red);
      this.shell(2, x, .225, .21, x > .5 ? colors[0] : colors[3]);
      this.shell(3.75, x, .36, .215, gold, 3, true);
    }
    this.shell(4, .5, .28, .31, gold, 3.1, true);
    if (t >= 0 && t < 6) {
      const stage = Math.floor(t / 2);
      const tint = [gold, '#ff83ab', gold][stage];
      this.wordBurst(event.title, .5, .345, .185, .89, t % 2, 2, tint);
      const subtitle = event.year ? String(new Date(event.target + 8 * 3600000).getUTCFullYear()) : event.subtitle;
      if (subtitle) this.wordBurst(subtitle, .5, .535, .088, .55, t % 2, 2, ivory, .345);
    }
    if (event.crowd) this.shell(6, .5, .34, .18, ivory, 1.6);
    if (event.crowd && t >= 6 && t < 9) {
      const n = event.people?.length;
      const message = n ? '来自 ' + n + ' 位朋友的祝福' : '愿美好如期而至';
      this.wordBurst(message, .5, .34, .08, .89, t - 6, 3);
      this.wordBurst('此刻，一起绽放', .5, .47, .06, .72, t - 6.2, 2.8, ivory, .34);
    }
    if (event.crowd && t >= 8 && t < finale + 3) {
      if (event.people?.length) this.chorus(event);
      else for (let i = 0; i < event.duration * 2; i++) this.shell(9 + i * .5, .14 + random(i) * .72, .18 + random(i + 34) * .34, .19, colors[i % 7]);
    }
    this.shell(finale, .5, .31, .34, gold, 4, true);
    this.shell(finale + 2, .5, .35, .21, gold, 2);
    if (t >= finale + 2) {
      this.wordBurst(event.ending, .5, .35, .089, .91, t - finale - 2, 5);
      this.wordBurst(event.closing, .5, .48, .089, .91, t - finale - 2.4, 4.6, ivory, .35);
    }
  }
}
