import { buildAmbientStyle } from '../firework/ambient-styles';
import { combineLiveShows, compileFirework, mulberry32, type BurstPlacement } from '../firework/compiler';
import { buildGoldChrysanthemumBurst } from '../firework/shells';
import type { ShowSimulation } from '../firework/simulation';
import { MAX_LIVE_DOTS, type ColorId } from '../firework/types';
import { buildTextPreset, type TextFont } from '../presets';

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
  locked?: boolean;
}

const palette: ColorId[] = ['blue', 'violet', 'pink', 'red', 'gold', 'white'];
const flight = 1;
type Cue = { at: number; fire: () => void };

// Only choreography lives here. The same two simulations as normal playback
// own the shells, particles, smoke and lights throughout the countdown.
export class CountdownScene {
  private cues: Cue[] = [];
  private origin = 0;
  private last = -Infinity;
  private beat = -Infinity;
  private aspect = 0;
  private audience = '';
  private lastPeople?: Festival['people'];
  private peopleKey = '';
  private audienceAt: number[] = [];
  private reportedAudience = new Set<number>();
  private patterns = new Map<string, ReturnType<typeof buildTextPreset>>();

  constructor(private main: ShowSimulation, private background: ShowSimulation,
    private ground: number, private reduced: boolean, private font: TextFont,
    private density: number, private sound: (level: number, note?: number) => void,
    private onAudience?: (index: number) => void) {}

  private get span() {
    return Math.min(22, 14.5 * this.aspect);
  }

  private text(at: number, message: string, placement: BurstPlacement, budget: number,
    offsets = [0], finale = false, density = this.density) {
    this.cues.push({ at, fire: () => {
      const count = Math.min(MAX_LIVE_DOTS, Math.round(budget * density));
      const key = count + '/' + message;
      let strokes = this.patterns.get(key);
      if (!strokes) {
        strokes = buildTextPreset(message, this.font, 'lines', 'gold', 'botan', count, true);
        this.patterns.set(key, strokes);
      }
      if (!strokes.length) return;
      const part = compileFirework(strokes, Math.round(5171 + at * 1000), 'live');
      const round = combineLiveShows([part], this.aspect, {
        bursts: [flight], offsets, seconds: offsets.at(-1)! + 4, scale: 2,
        petals: offsets.length > 1, finale,
      }, placement);
      this.main.queueLive(round, at - flight - this.origin);
    } });
  }

  private shell(at: number, x: number, y: number, color: ColorId, style = 'peony', scale = .65) {
    this.cues.push({ at, fire: () => {
      const rng = mulberry32(Math.round(at * 10000 + x * 71));
      const stars = buildAmbientStyle(style, { x, y, color, rng, scale });
      this.background.launchAmbient({ x, y, scale, flightTime: flight, stars },
        at - flight - this.origin - this.background.time);
    } });
  }

  private arrange(event: Festival) {
    const { count } = event;
    const center = { x: 0, y: 1.5, width: Math.min(12, this.span * .88), height: 4.2, radius: 1 };
    this.text(-count - 4, event.opening + '\n' + event.invitation, { ...center, color: 'white', life: 3.7 }, 1020);
    for (let i = count; i >= 1; i--) {
      const color = i <= 3 ? 'gold' : palette[(count - i) % palette.length];
      this.text(-i, String(i), { ...center, height: i <= 3 ? 5 : 4.1, color, life: 1.08, radius: .8 }, 400);
      if (i > 1) this.shell(-i, this.span * (i % 2 ? -.33 : .33), i % 3 + .3, color);
    }
    const subtitle = event.year ? String(new Date(event.target + 8 * 3600000).getUTCFullYear()) : event.subtitle;
    this.text(0, subtitle ? event.title + '\n' + subtitle : event.title,
      { ...center, radius: 1.22, height: 5.1 }, 1050, [0, 2, 4], true);
    for (const side of [-1, 1]) {
      const x = this.span * .36 * side;
      this.shell(.3, x, .4, 'red');
      this.shell(2, x, 3.4, side > 0 ? 'blue' : 'pink', 'ring');
      this.shell(3.8, x, 2.1, 'gold', 'willow');
    }
    if (event.crowd) {
      this.shell(6, -.3 * this.span, 2.1, 'gold', 'willow');
      this.shell(6, .3 * this.span, 2.1, 'gold', 'willow');
    }
    const finale = event.crowd ? 8 + event.duration : 5;
    this.cues.push({ at: finale, fire: () => {
      const burst = buildGoldChrysanthemumBurst(mulberry32(2027));
      this.main.queueLive({ ...burst, stars: burst.stars.map(s => ({ ...s, x: 0, y: 2 })),
        centers: [{ x: 0, y: 2, delay: 0, color: 'gold' }], burstY: 2, burstTime: flight,
        satellites: [], duration: 4, seed: 2027, colorCount: 1, sourceCount: 1, coastTime: .12 },
      finale - flight - this.origin);
    } });
    this.text(finale + 2, event.ending + '\n' + event.closing, { ...center, life: 4.4 }, 1040, [0], true);
  }

  private chorus(event: Festival) {
    const people = event.people ?? [];
    const n = people.length;
    const headline = n ? '来自' + n + '位朋友的祝福' : '愿美好如期而至';
    this.text(7, headline + '\n此刻，一起绽放',
      { x: 0, y: 1.5, width: Math.min(13, this.span * .9), height: 4, color: 'white', radius: .85, life: 2.35 }, 1040);
    const featured = Math.ceil(n * .15);
    const visible = Math.ceil(n * .5);
    const rng = mulberry32(2026);
    for (let i = 0; i < n; i++) {
      const color = palette[i % palette.length];
      if (i >= visible) {
        const at = 9 + (event.duration - 1) * (i - visible) / (n - visible);
        this.audienceAt[i] = at;
        this.shell(at,
          this.span * (rng() - .5) * .88, -1.6 + rng() * 7, color, i % 2 ? 'palm' : 'peony', .42);
        continue;
      }
      const near = i < featured;
      const index = near ? i : i - featured;
      const columns = near || this.aspect < 1 ? 2 : 3;
      const lanes = columns * 2;
      const slot = index * 5 % lanes;
      const spacing = event.duration / Math.max(lanes, near ? featured : visible - featured);
      const { user, text } = people[i];
      const message = near && user ? text + '\n@' + Array.from(user).slice(0, 9).join('') : text;
      const at = 9 + index * spacing;
      this.audienceAt[i] = at;
      this.text(at, message, {
        x: n === 1 ? 0 : ((slot % columns + .5) / columns - .5) * this.span,
        y: n === 1 ? 1.5 : (near ? 3.4 : 5.55) - Math.floor(slot / columns) * 4.4,
        width: this.span * .84 / columns, height: near ? 1.85 : .96,
        life: Math.min(near ? 2.65 : 1.55, Math.max(1.08, spacing * lanes)), radius: near ? .44 : .24, color,
      }, near ? 440 : 260, [0], false, Math.min(this.density, 1.6));
    }
    if (n < 18) for (let i = 0; i < event.duration * 2; i++) {
      this.shell(9 + i * .5, this.span * (i % 2 ? -.34 : .34), rng() * 5, palette[i % palette.length]);
    }
  }

  advance(event: Festival, now: number, aspect: number) {
    const t = (now - event.zero) / 1000;
    if (this.lastPeople !== event.people) {
      this.lastPeople = event.people;
      this.peopleKey = JSON.stringify(event.people);
    }
    const audience = event.crowd && t >= 6 ? this.peopleKey : '';
    // Reconstruct only the still-visible portion on reconnect or rotation.
    if (aspect !== this.aspect || t - this.last > 1 || t < this.last - .1 || (this.audience && audience !== this.audience)) {
      this.origin = Math.max(-event.count - 5, t - 7);
      this.last = this.origin;
      this.aspect = aspect;
      this.cues = [];
      this.audience = '';
      this.audienceAt = [];
      this.main.start({ stars: [], centers: [], satellites: [], burstTime: 0, burstY: 1.5,
        liveFx: true, blessing: true, seed: 103, duration: (event.end - event.zero) / 1000 - this.origin + 1,
        sourceCount: 0, colorCount: 0 }, this.reduced, this.ground);
      this.background.startAmbient(this.reduced, this.ground);
      this.arrange(event);
      this.cues.sort((a, b) => a.at - b.at);
    }
    if (audience && !this.audience) {
      this.audience = audience;
      this.chorus(event);
      this.cues.sort((a, b) => a.at - b.at);
    }
    while (this.cues.length && this.cues[0].at <= t + flight + .15) {
      const cue = this.cues.shift()!;
      if (cue.at >= this.origin) cue.fire();
    }
    let delta = Math.max(0, t - this.last);
    this.last += delta;
    this.main.update(delta);
    while (delta > 0) {
      this.background.update(Math.min(delta, .05));
      delta -= .05;
    }
    if (event.locked && this.onAudience) {
      this.audienceAt.forEach((at, index) => {
        if (t < at || at < this.origin || this.reportedAudience.has(index)) return;
        this.reportedAudience.add(index);
        this.onAudience?.(index);
      });
    }
    const beat = Math.floor(t);
    if (beat <= this.beat) return;
    this.beat = beat;
    if (t - beat >= .25) return;
    const finale = event.crowd ? 8 + event.duration : 5;
    if (beat < 0 && beat >= -event.count) this.sound(beat < -1 ? .23 : 0, 392 * 2 ** ((event.count + beat) % 8 / 12));
    else if (beat === 0 || beat === finale) this.sound(1);
    else if (beat === -event.count - 4 || beat === 2 || beat === 4 || (event.crowd && beat === 7)
      || beat === finale + 2 || (beat >= 9 && beat < finale)) this.sound(.48);
  }
}
