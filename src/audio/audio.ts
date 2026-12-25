import { BURST_TIME, TARGET_TIME } from '../firework/types';
import { makeFireworkSounds } from './fireworks';

type AudioFactory = () => AudioContext;

const nf = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12);

export type SfxPreset = 'default' | 'whistle-boom' | 'whistle' | 'boom' | 'realistic';

const SFX_LIFT_STYLE: Record<SfxPreset, 'classic' | 'thump' | 'whistle'> = {
  default: 'classic',
  'whistle-boom': 'whistle',
  whistle: 'whistle',
  boom: 'thump',
  realistic: 'thump',
};

const SFX_BURST_STYLE: Record<SfxPreset, 'classic' | 'crack' | 'boom'> = {
  default: 'classic',
  'whistle-boom': 'boom',
  whistle: 'crack',
  boom: 'boom',
  realistic: 'crack',
};

// Leave single shells linear. Round off overlapping transients before the
// master compressor, whose attack is too slow to catch simultaneous cracks.
function connectShow(ctx: AudioContext, input: GainNode, master: GainNode, classic: boolean): void {
  if (classic) {
    input.connect(master);
    return;
  }
  const limiter = ctx.createWaveShaper();
  const curve = new Float32Array(2049);
  for (let i = 0; i < curve.length; i++) {
    const x = i / 1024 - 1;
    const excess = Math.max(0, Math.abs(x) - 0.8);
    curve[i] = x - Math.sign(x) * 2.5 * excess * excess;
  }
  limiter.curve = curve;
  input.connect(limiter).connect(master);
}

interface ArpNote {
  at: number;
  midi: number;
  vel: number;
  pan: number;
}

interface ChordStep {
  at: number;
  dur: number;
  notes: number[];
  bass: number;
  arp: ArpNote[];
}

/**
 * Original score in D major pentatonic (D E F# A B).
 * D(add9) – Bm7 – Gmaj9 – A(sus) over roughly nine seconds.
 * Timings are relative to the start of the show audio.
 */
const SCORE: ChordStep[] = [
  {
    at: 0,
    dur: 3.2,
    notes: [50, 57, 62, 66],
    bass: 38,
    arp: [
      { at: 0.6, midi: 74, vel: 0.5, pan: -0.3 },
      { at: 1.06, midi: 69, vel: 0.42, pan: 0.24 },
      { at: 1.52, midi: 66, vel: 0.36, pan: -0.18 },
      { at: 2.4, midi: 64, vel: 0.3, pan: 0.3 },
    ],
  },
  {
    at: 2.6,
    dur: 3.0,
    notes: [47, 54, 59, 62],
    bass: 35,
    arp: [
      { at: 0.16, midi: 71, vel: 0.42, pan: 0.3 },
      { at: 0.62, midi: 66, vel: 0.36, pan: -0.25 },
      { at: 1.08, midi: 74, vel: 0.4, pan: 0.18 },
      { at: 1.96, midi: 64, vel: 0.3, pan: -0.3 },
      { at: 2.42, midi: 78, vel: 0.28, pan: 0.12 },
    ],
  },
  {
    at: 5,
    dur: 2.6,
    notes: [43, 50, 55, 59, 66],
    bass: 31,
    arp: [
      { at: 0.18, midi: 71, vel: 0.38, pan: -0.2 },
      { at: 0.64, midi: 74, vel: 0.36, pan: 0.24 },
      { at: 1.1, midi: 76, vel: 0.34, pan: -0.28 },
      { at: 2, midi: 69, vel: 0.28, pan: 0.2 },
    ],
  },
  {
    at: 7,
    dur: 1.9,
    notes: [45, 52, 57, 62],
    bass: 33,
    arp: [
      { at: 0.2, midi: 69, vel: 0.32, pan: -0.2 },
      { at: 0.66, midi: 76, vel: 0.28, pan: 0.2 },
      { at: 1.52, midi: 74, vel: 0.24, pan: -0.1 },
    ],
  },
];

export class ShowAudio {
  enabled = true;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private effects: GainNode | null = null;
  private reverb: ConvolverNode | null = null;
  private delay: DelayNode | null = null;
  private showGain: GainNode | null = null;
  private chimeDelaySend: GainNode | null = null;
  private ambientNodes: AudioScheduledSourceNode[] = [];
  private noise: AudioBuffer | null = null;
  private fireworks: ReturnType<typeof makeFireworkSounds> | null = null;
  private liftVariant = 0;
  private burstVariant = 0;
  private sfx: SfxPreset = 'default';
  private effectsVolume = 1;
  private createContext: AudioFactory;

  constructor(createContext?: AudioFactory) {
    this.createContext = createContext ?? (() => new AudioContext());
  }

  get available(): boolean {
    return typeof window !== 'undefined' && 'AudioContext' in window;
  }

  get running(): boolean {
    return this.ctx?.state === 'running';
  }

  async unlock(): Promise<void> {
    const ctx = this.ensure();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // Autoplay policies can still reject; the toggle retries on the next gesture.
      }
    }
  }

  setEnabled(value: boolean, fade = 0.04): void {
    this.enabled = value;
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    if (fade > 0) this.master.gain.setTargetAtTime(value ? 1 : 0, now, fade);
    else this.master.gain.setValueAtTime(value ? 1 : 0, now);
    if (value && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  toggle(): boolean {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  setSfx(value: string): void {
    if (value in SFX_LIFT_STYLE) this.sfx = value as SfxPreset;
  }

  setEffectsVolume(volume: number): void {
    this.effectsVolume = volume;
    if (this.ctx && this.effects) this.effects.gain.setTargetAtTime(volume, this.ctx.currentTime, .04);
  }

  createLiveInput(volume: number): GainNode | null {
    const ctx = this.ensure();
    if (!ctx || !this.master) return null;
    const input = ctx.createGain();
    input.gain.value = volume;
    input.connect(this.master);
    return input;
  }

  playShow(
    burstTime = BURST_TIME, satelliteDelays: number[] = [], coastTime = 0,
    followUps: { delay: number; flightTime?: number }[] = [], withMusic = true, elapsed?: number, gift = false,
  ): void {
    const synchronized = elapsed !== undefined;
    if (!this.enabled) return;
    const ctx = this.ensure();
    if (!ctx) return;
    if (!('startRendering' in ctx) && ctx.state === 'suspended') {
      void ctx.resume();
    }
    this.stopShow(0.05);
    this.fireworks ??= makeFireworkSounds(ctx);

    const lead = this.sfx === 'default' ? 0.08 : 0;
    const start = ctx.currentTime + (synchronized ? -elapsed : lead);
    const burst = start + burstTime;
    const showGain = ctx.createGain();
    showGain.gain.value = 1;
    connectShow(ctx, showGain, this.effects!, this.sfx === 'default');
    this.showGain = showGain;

    if (gift && (elapsed ?? 0) < 0.25) {
      const cue = ctx.currentTime + 0.02;
      [76, 83, 88].forEach((note, i) => this.playBell(showGain, null, cue + i * 0.135, note, 0.055, 0));
    }
    if (withMusic) {
      const music = this.scheduleMusic(showGain, start);
      this.scheduleChimes(music, start, burst);
    }
    for (const { delay, flightTime = burstTime } of [{ delay: 0 }, ...followUps]) {
      const launch = delay + (burstTime - flightTime);
      if (launch >= (elapsed ?? 0)) {
        this.scheduleLaunch(ctx, showGain, start + launch, burst + delay - coastTime);
      }
      if (burstTime + delay >= (elapsed ?? 0)) {
        this.scheduleBurst(ctx, showGain, burst + delay, delay ? 0.85 : 1, synchronized);
      }
    }
    for (const delay of satelliteDelays) {
      if (burstTime + delay < (elapsed ?? 0)) continue;
      this.scheduleBurst(ctx, showGain, burst + delay, synchronized ? 0.95 : 0.5, synchronized);
    }
  }

  prepareSounds(): void {
    if (this.ctx && this.enabled) this.fireworks ??= makeFireworkSounds(this.ctx);
  }

  festivalBeat(level: number, note?: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.running || !this.enabled || !this.effects) return;
    if (!this.showGain) {
      this.showGain = ctx.createGain();
      connectShow(ctx, this.showGain, this.effects, this.sfx === 'default');
    }
    const now = ctx.currentTime;
    this.fireworks ??= makeFireworkSounds(ctx);
    if (level) {
      this.scheduleBurst(ctx, this.showGain, now, level, true);
    }
    if (note) {
      const bell = ctx.createOscillator();
      const envelope = ctx.createGain();
      bell.frequency.value = note;
      envelope.gain.setValueAtTime(.115, now);
      envelope.gain.exponentialRampToValueAtTime(.0001, now + .8);
      bell.connect(envelope).connect(this.showGain);
      bell.start(now);
      bell.stop(now + .8);
      if (!level) this.scheduleLaunch(ctx, this.showGain, now, now + 1);
    }
  }

  stopShow(fade = 0.35): void {
    const ctx = this.ctx;
    const gain = this.showGain;
    const now = ctx ? ctx.currentTime : 0;
    for (const node of this.ambientNodes) {
      try {
        node.stop(now + fade + 0.1);
      } catch {
        // already stopped
      }
    }
    this.ambientNodes = [];
    this.chimeDelaySend = null;
    this.showGain = null;
    if (!ctx || !gain) return;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(0, now + fade);
    window.setTimeout(() => {
      try {
        gain.disconnect();
      } catch {
        // already disconnected
      }
    }, (fade + 0.4) * 1000);
  }

  dispose(): void {
    this.stopShow(0.05);
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.master = null;
    this.effects = null;
    this.reverb = null;
    this.delay = null;
    this.noise = null;
    this.fireworks = null;
  }

  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (!this.available) return null;
    const ctx = this.createContext();
    const master = ctx.createGain();
    const effects = ctx.createGain();
    effects.gain.value = this.effectsVolume;
    effects.connect(master);
    master.gain.value = this.enabled ? 1 : 0;
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 18;
    compressor.ratio.value = 3;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.25;
    master.connect(compressor);
    compressor.connect(ctx.destination);

    const reverb = ctx.createConvolver();
    reverb.buffer = this.makeImpulse(ctx, 3.2, 2.2);
    const reverbGain = ctx.createGain();
    reverbGain.gain.value = 0.3;
    reverb.connect(reverbGain);
    reverbGain.connect(effects);

    const delay = ctx.createDelay(1.2);
    delay.delayTime.value = 0.46;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.32;
    const damp = ctx.createBiquadFilter();
    damp.type = 'lowpass';
    damp.frequency.value = 2400;
    delay.connect(damp);
    damp.connect(feedback);
    feedback.connect(delay);
    const delayReturn = ctx.createGain();
    delayReturn.gain.value = 0.42;
    damp.connect(delayReturn);
    delayReturn.connect(effects);

    this.ctx = ctx;
    this.master = master;
    this.effects = effects;
    this.reverb = reverb;
    this.delay = delay;
    this.noise = this.makeNoise(ctx, 3);
    return ctx;
  }

  private makeImpulse(ctx: AudioContext, seconds: number, decay: number): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    const preDelay = Math.floor(ctx.sampleRate * 0.018);
    for (let channel = 0; channel < 2; channel += 1) {
      const data = buffer.getChannelData(channel);
      let dark = 0;
      for (let i = 0; i < length; i += 1) {
        const white = Math.random() * 2 - 1;
        dark = dark * 0.42 + white * 0.58;
        const t = i / length;
        const env =
          i < preDelay ? 0 : Math.exp(-t * decay) * Math.pow(1 - t, 1.3);
        data[i] = dark * env;
      }
    }
    return buffer;
  }

  private makeNoise(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      last = last * 0.34 + white * 0.66;
      data[i] = last;
    }
    data[length - 1] = 0;
    return buffer;
  }

  private scheduleMusic(destination: AudioNode, start: number): AudioNode {
    const ctx = this.ctx!;
    const music = ctx.createGain();
    music.gain.value = 0.62;
    music.connect(destination);
    const reverbSend = ctx.createGain();
    reverbSend.gain.value = 0.3;
    music.connect(reverbSend);
    reverbSend.connect(this.reverb!);
    const delaySend = ctx.createGain();
    delaySend.gain.value = 0.5;
    delaySend.connect(this.delay!);
    this.chimeDelaySend = delaySend;

    this.startSeaBed(music, start);
    for (const chord of SCORE) {
      const at = start + chord.at;
      this.playPadChord(music, at, chord.notes, chord.dur);
      this.playBass(music, at, chord.bass, chord.dur);
      for (const arp of chord.arp) {
        this.playPluck(music, delaySend, at + arp.at, arp.midi, 0.09 * arp.vel, arp.pan);
      }
    }
    return music;
  }

  private scheduleChimes(
    music: AudioNode,
    start: number,
    burst: number,
  ): void {
    const send = this.chimeDelaySend;
    const lock = burst + TARGET_TIME;
    [74, 81, 83, 86, 90].forEach((midi, index) => {
      this.playBell(music, send, lock + index * 0.11, midi, 0.018 + index * 0.003, (index - 2) * 0.26);
    });
    this.playBell(music, send, start + 7.6, 74, 0.026, 0.1);
  }

  private startSeaBed(destination: AudioNode, start: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.noise) return;
    const bed = ctx.createGain();
    bed.gain.setValueAtTime(0.0001, start);
    bed.gain.linearRampToValueAtTime(0.055, start + 2.1);
    bed.gain.setValueAtTime(0.055, start + 6);
    bed.gain.exponentialRampToValueAtTime(0.0001, start + 8.4);
    bed.connect(destination);

    const layers = [
      { freq: 300, q: 0.6, pan: -0.45, gain: 0.6, lfo: 0.061 },
      { freq: 460, q: 0.5, pan: 0.45, gain: 0.5, lfo: 0.083 },
    ];
    for (const layer of layers) {
      const source = ctx.createBufferSource();
      source.buffer = this.noise;
      source.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = layer.freq;
      filter.Q.value = layer.q;
      const gain = ctx.createGain();
      gain.gain.value = layer.gain;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = layer.lfo;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = layer.gain * 0.55;
      lfo.connect(lfoGain);
      lfoGain.connect(gain.gain);
      const panner = ctx.createStereoPanner();
      panner.pan.value = layer.pan;
      source.connect(filter);
      filter.connect(gain);
      gain.connect(panner);
      panner.connect(bed);
      source.start(start);
      lfo.start(start);
      source.stop(start + 8.8);
      lfo.stop(start + 8.8);
      this.ambientNodes.push(source, lfo);
    }

    const body = ctx.createBufferSource();
    body.buffer = this.noise;
    body.loop = true;
    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 150;
    const bodyGain = ctx.createGain();
    bodyGain.gain.value = 0.35;
    body.connect(lowpass);
    lowpass.connect(bodyGain);
    bodyGain.connect(bed);
    body.start(start);
    body.stop(start + 8.8);
    this.ambientNodes.push(body);
  }

  private playPadChord(destination: AudioNode, time: number, notes: number[], dur: number): void {
    const ctx = this.ctx!;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.4;
    filter.frequency.setValueAtTime(520, time);
    filter.frequency.linearRampToValueAtTime(1250, time + Math.min(1.9, dur * 0.6));
    filter.frequency.linearRampToValueAtTime(720, time + dur + 0.4);
    const gain = ctx.createGain();
    const level = 0.16;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(level, time + 1.1);
    gain.gain.setValueAtTime(level, time + Math.max(1.3, dur - 0.8));
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur + 1);
    filter.connect(gain);
    gain.connect(destination);

    notes.forEach((midi, index) => {
      const freq = nf(midi);
      const panner = ctx.createStereoPanner();
      const spread = notes.length === 1 ? 0 : index / (notes.length - 1) - 0.5;
      panner.pan.value = spread * 0.6;
      panner.connect(filter);
      for (const detune of [-7, 6]) {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.value = freq;
        osc.detune.value = detune;
        const voice = ctx.createGain();
        voice.gain.value = 0.45 / notes.length;
        osc.connect(voice);
        voice.connect(panner);
        osc.start(time);
        osc.stop(time + dur + 1.1);
      }
    });
  }

  private playBass(destination: AudioNode, time: number, midi: number, dur: number): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = nf(midi);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(0.05, time + 0.9);
    gain.gain.setValueAtTime(0.05, time + Math.max(1.2, dur - 0.7));
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur + 0.8);
    osc.connect(gain);
    gain.connect(destination);
    osc.start(time);
    osc.stop(time + dur + 0.9);
  }

  private playPluck(
    destination: AudioNode,
    delaySend: GainNode,
    time: number,
    midi: number,
    level: number,
    pan: number,
  ): void {
    const ctx = this.ctx!;
    const freq = nf(midi);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.8;
    filter.frequency.setValueAtTime(Math.min(6500, freq * 9), time);
    filter.frequency.exponentialRampToValueAtTime(Math.max(420, freq * 2.1), time + 0.85);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, time);
    amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), time + 0.008);
    amp.gain.exponentialRampToValueAtTime(0.0001, time + 1.35);
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;

    const main = ctx.createOscillator();
    main.type = 'triangle';
    main.frequency.value = freq;
    const overtone = ctx.createOscillator();
    overtone.type = 'sine';
    overtone.frequency.value = freq * 2.004;
    const overtoneGain = ctx.createGain();
    overtoneGain.gain.value = 0.22;

    main.connect(filter);
    overtone.connect(overtoneGain);
    overtoneGain.connect(filter);
    filter.connect(amp);
    amp.connect(panner);
    panner.connect(destination);
    panner.connect(delaySend);
    main.start(time);
    overtone.start(time);
    main.stop(time + 1.4);
    overtone.stop(time + 1.4);
  }

  private playBell(
    destination: AudioNode,
    delaySend: GainNode | null,
    time: number,
    midi: number,
    level: number,
    pan: number,
  ): void {
    const ctx = this.ctx!;
    const freq = nf(midi);
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, time);
    amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), time + 0.006);
    amp.gain.exponentialRampToValueAtTime(0.0001, time + 1.9);
    panner.connect(destination);
    if (delaySend) panner.connect(delaySend);
    amp.connect(panner);

    const partials: Array<[number, number]> = [
      [1, 1],
      [2.01, 0.32],
      [3.02, 0.12],
    ];
    for (const [ratio, weight] of partials) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq * ratio;
      const partialGain = ctx.createGain();
      partialGain.gain.value = weight;
      osc.connect(partialGain);
      partialGain.connect(amp);
      osc.start(time);
      osc.stop(time + 1.95);
    }
  }

  private scheduleLaunch(
    ctx: AudioContext,
    destination: AudioNode,
    start: number,
    cutoff: number,
  ): void {
    const style = SFX_LIFT_STYLE[this.sfx];
    const lifts = this.fireworks!.lifts[style];
    const buffer = lifts[this.liftVariant++ % lifts.length];
    const time = start + 0.035;
    const duration = Math.min(buffer.duration, cutoff - time);
    if (duration <= 0) return;

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.75, time);
    gain.gain.setValueAtTime(0.75, time + Math.max(0, duration - 0.065));
    gain.gain.linearRampToValueAtTime(0, time + duration);
    source.connect(gain);
    gain.connect(destination);
    source.start(time, 0, duration);
  }

  private scheduleBurst(
    ctx: AudioContext,
    destination: AudioNode,
    burst: number,
    scale: number,
    synchronized: boolean,
  ): void {
    const style = SFX_BURST_STYLE[this.sfx];
    const bursts = this.fireworks!.bursts[style];
    const source = ctx.createBufferSource();
    source.buffer = bursts[this.burstVariant++ % bursts.length];
    const gain = ctx.createGain();
    gain.gain.value = scale;
    source.connect(gain);
    gain.connect(destination);
    const offset = !synchronized && style === 'classic' ? 0.075 + (1 - scale) * 0.09 : 0;
    source.start(burst + offset);
  }
}
