import { BURST_TIME, TARGET_TIME } from '../firework/types';

type AudioFactory = () => AudioContext;

const nf = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12);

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
  private reverb: ConvolverNode | null = null;
  private delay: DelayNode | null = null;
  private showGain: GainNode | null = null;
  private chimeDelaySend: GainNode | null = null;
  private ambientNodes: AudioScheduledSourceNode[] = [];
  private noise: AudioBuffer | null = null;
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

  setEnabled(value: boolean): void {
    this.enabled = value;
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(value ? 1 : 0, now, 0.04);
    if (value && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  toggle(): boolean {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  playShow(burstTime = BURST_TIME, satelliteDelays: number[] = [], coastTime = 0, followUps: number[] = []): void {
    if (!this.enabled) return;
    const ctx = this.ensure();
    if (!ctx) return;
    if (!('startRendering' in ctx) && ctx.state === 'suspended') {
      void ctx.resume();
    }
    this.stopShow(0.05);

    const start = ctx.currentTime + 0.08;
    const burst = start + burstTime;
    const showGain = ctx.createGain();
    showGain.gain.value = 1;
    showGain.connect(this.master!);
    const reverbSend = ctx.createGain();
    reverbSend.gain.value = 0.2;
    showGain.connect(reverbSend);
    reverbSend.connect(this.reverb!);
    this.showGain = showGain;

    const music = this.scheduleMusic(showGain, start);
    this.scheduleChimes(music, start, burst, satelliteDelays);
    this.scheduleLaunch(ctx, showGain, start, burst - coastTime);
    this.scheduleBurst(ctx, showGain, burst, 1);
    for (const delay of followUps) {
      this.scheduleLaunch(ctx, showGain, start + delay, burst + delay - coastTime);
      this.scheduleBurst(ctx, showGain, burst + delay, 0.85);
    }
    for (const delay of satelliteDelays) {
      this.scheduleBurst(ctx, showGain, burst + delay, 0.5);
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
    this.reverb = null;
    this.delay = null;
    this.noise = null;
  }

  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (!this.available) return null;
    const ctx = this.createContext();
    const master = ctx.createGain();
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
    reverbGain.connect(master);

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
    delayReturn.connect(master);

    this.ctx = ctx;
    this.master = master;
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
    music.gain.value = 1;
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
    satelliteDelays: number[],
  ): void {
    const send = this.chimeDelaySend;
    this.playBell(music, send, burst + 0.2, 86, 0.04, 0);
    const satelliteNotes = [81, 83, 78];
    satelliteDelays.forEach((delay, index) => {
      const pan = ((index % 2) * 2 - 1) * 0.4;
      this.playBell(music, send, burst + delay + 0.07, satelliteNotes[index % 3], 0.028, pan);
    });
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
    burst: number,
  ): void {
    const duration = Math.max(0.3, burst - start);
    const whistle = ctx.createOscillator();
    whistle.type = 'triangle';
    whistle.frequency.setValueAtTime(180, start);
    whistle.frequency.exponentialRampToValueAtTime(760, burst - 0.02);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 0.85;
    filter.frequency.setValueAtTime(820, start);
    filter.frequency.exponentialRampToValueAtTime(2300, burst - 0.02);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.045, start + Math.min(0.18, duration * 0.4));
    gain.gain.setValueAtTime(0.045, Math.max(start + 0.2, burst - 0.18));
    gain.gain.exponentialRampToValueAtTime(0.0001, burst + 0.03);
    whistle.connect(filter);
    filter.connect(gain);
    gain.connect(destination);
    whistle.start(start);
    whistle.stop(burst + 0.05);

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(62, start);
    sub.frequency.linearRampToValueAtTime(118, burst);
    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.0001, start);
    subGain.gain.exponentialRampToValueAtTime(0.04, start + 0.2);
    subGain.gain.exponentialRampToValueAtTime(0.0001, burst + 0.04);
    sub.connect(subGain);
    subGain.connect(destination);
    sub.start(start);
    sub.stop(burst + 0.06);

    if (!this.noise) return;
    const whoosh = ctx.createBufferSource();
    whoosh.buffer = this.noise;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 0.7;
    band.frequency.setValueAtTime(480, start);
    band.frequency.exponentialRampToValueAtTime(1700, burst);
    const whooshGain = ctx.createGain();
    whooshGain.gain.setValueAtTime(0.0001, start);
    whooshGain.gain.linearRampToValueAtTime(0.04, start + duration * 0.8);
    whooshGain.gain.exponentialRampToValueAtTime(0.0001, burst + 0.05);
    whoosh.connect(band);
    band.connect(whooshGain);
    whooshGain.connect(destination);
    whoosh.start(start);
    whoosh.stop(burst + 0.08);
  }

  private scheduleBurst(
    ctx: AudioContext,
    destination: AudioNode,
    burst: number,
    scale = 1,
  ): void {
    const bus = ctx.createGain();
    bus.gain.value = scale;
    bus.connect(destination);

    const boom = ctx.createOscillator();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(126, burst);
    boom.frequency.exponentialRampToValueAtTime(33, burst + 0.7);
    const boomGain = ctx.createGain();
    boomGain.gain.setValueAtTime(0.0001, burst);
    boomGain.gain.exponentialRampToValueAtTime(0.55, burst + 0.012);
    boomGain.gain.exponentialRampToValueAtTime(0.0001, burst + 1.05);
    boom.connect(boomGain);
    boomGain.connect(bus);
    boom.start(burst);
    boom.stop(burst + 1.1);

    if (this.noise) {
      const crack = ctx.createBufferSource();
      crack.buffer = this.noise;
      const crackFilter = ctx.createBiquadFilter();
      crackFilter.type = 'highpass';
      crackFilter.frequency.value = 900;
      const crackGain = ctx.createGain();
      crackGain.gain.setValueAtTime(0.0001, burst);
      crackGain.gain.exponentialRampToValueAtTime(0.14, burst + 0.006);
      crackGain.gain.exponentialRampToValueAtTime(0.0001, burst + 0.11);
      crack.connect(crackFilter);
      crackFilter.connect(crackGain);
      crackGain.connect(bus);
      crack.start(burst);
      crack.stop(burst + 0.13);

      const body = ctx.createBufferSource();
      body.buffer = this.noise;
      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.setValueAtTime(2200, burst);
      lowpass.frequency.exponentialRampToValueAtTime(160, burst + 0.7);
      lowpass.Q.value = 0.9;
      const bodyGain = ctx.createGain();
      bodyGain.gain.setValueAtTime(0.0001, burst);
      bodyGain.gain.exponentialRampToValueAtTime(0.34, burst + 0.015);
      bodyGain.gain.exponentialRampToValueAtTime(0.0001, burst + 1);
      body.connect(lowpass);
      lowpass.connect(bodyGain);
      bodyGain.connect(bus);
      body.start(burst);
      body.stop(burst + 1.1);

      const sizzle = ctx.createBufferSource();
      sizzle.buffer = this.noise;
      const highpass = ctx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.value = 4800;
      const sizzleGain = ctx.createGain();
      sizzleGain.gain.setValueAtTime(0.0001, burst);
      sizzleGain.gain.exponentialRampToValueAtTime(0.035, burst + 0.055);
      sizzleGain.gain.exponentialRampToValueAtTime(0.0001, burst + 1.5);
      sizzle.connect(highpass);
      highpass.connect(sizzleGain);
      sizzleGain.connect(bus);
      sizzle.start(burst);
      sizzle.stop(burst + 1.6);
    }

    const grains = Math.round(18 * Math.min(1.1, scale + 0.2));
    for (let i = 0; i < grains; i += 1) {
      const time = burst + 0.12 + Math.random() * 1.9;
      this.scheduleCrackle(ctx, bus, time);
    }
    const chimes = scale >= 0.9 ? 5 : 3;
    for (let i = 0; i < chimes; i += 1) {
      const time = burst + 0.15 + Math.random() * 1.25;
      this.scheduleChimeNote(ctx, bus, time);
    }
  }

  private scheduleCrackle(ctx: AudioContext, destination: AudioNode, time: number): void {
    if (!this.noise) return;
    const length = 0.018 + Math.random() * 0.05;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 2000 + Math.random() * 3600;
    band.Q.value = 3 + Math.random() * 3;
    const gain = ctx.createGain();
    const peak = 0.008 + Math.random() * 0.028;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(peak, time + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + length);
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.random() * 1.4 - 0.7;
    source.connect(band);
    band.connect(gain);
    gain.connect(panner);
    panner.connect(destination);
    source.start(time);
    source.stop(time + length + 0.01);
  }

  private scheduleChimeNote(ctx: AudioContext, destination: AudioNode, time: number): void {
    const notes = [74, 76, 78, 81, 83, 86];
    const midi = notes[Math.floor(Math.random() * notes.length)];
    const level = 0.012 + Math.random() * 0.02;
    const pan = Math.random() * 1.2 - 0.6;
    this.playBell(destination, this.chimeDelaySend, time, midi, level, pan);
  }
}
