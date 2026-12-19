// Short, original pressure waves and stereo reflections for open-air fireworks.
const coefficient = (rate: number, hz: number): number => 1 - Math.exp(-2 * Math.PI * hz / rate);
const noise = (): number => Math.random() * 2 - 1;

function impact(rate: number, brightness: number, decay: number): Float32Array {
  const wave = new Float32Array(Math.round(rate * 0.78));
  const fast = coefficient(rate, brightness);
  const bass = coefficient(rate, 142);
  const floor = coefficient(rate, 32);
  let edge = 0;
  let body = 0;
  let drift = 0;
  for (let i = 0; i < wave.length; i++) {
    const t = i / rate;
    const white = noise();
    edge += (white - edge) * fast;
    body += (edge - body) * bass;
    drift += (body - drift) * floor;
    const attack = Math.min(1, t * 1600);
    const snap = (edge - body) * Math.exp(-t * 52) * 0.58;
    const pressure = (body - drift) * Math.exp(-t * decay) * 2.8;
    wave[i] = attack * (snap + pressure) * Math.min(1, (0.78 - t) * 14);
  }
  return wave;
}

function addReflection(
  output: Float32Array,
  wave: Float32Array,
  delay: number,
  gain: number,
  filter: number,
): void {
  let low = 0;
  for (let i = 0; i < wave.length && delay + i < output.length; i++) {
    low += (wave[i] - low) * filter;
    output[delay + i] += low * gain;
  }
}

function addEmbers(left: Float32Array, right: Float32Array, rate: number): void {
  for (let i = 0; i < 16; i++) {
    const t = 0.19 + Math.random() ** 1.6 * 1.85;
    const start = Math.round(t * rate);
    const decay = 105 + Math.random() * 145;
    const pan = Math.random() * 0.6 + 0.2;
    const gain = (0.022 + Math.random() * 0.048) * Math.exp(-t * 0.85);
    let low = 0;
    for (let j = 0; j < Math.ceil(rate * 0.052); j++) {
      const white = noise();
      low += (white - low) * 0.18;
      const time = j / rate;
      const pop = (white - low) * gain * Math.min(1, time * 950) * Math.exp(-time * decay);
      left[start + j] += pop * pan;
      right[start + j] += pop * (1 - pan);
    }
  }
}

function normalize(left: Float32Array, right: Float32Array, targetPeak: number): void {
  let peak = 0;
  for (let i = 0; i < left.length; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const scale = targetPeak / Math.max(peak, 0.001);
  for (let i = 0; i < left.length; i++) {
    left[i] *= scale;
    right[i] *= scale;
  }
}

function makeLift(ctx: BaseAudioContext, variant: number): AudioBuffer {
  const rate = ctx.sampleRate;
  const buffer = ctx.createBuffer(2, Math.round(rate * 1.48), rate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  const wave = impact(rate, 1400 + variant * 160, 23);
  addReflection(left, wave, 0, 1, 1);
  addReflection(right, wave, Math.round(0.0004 * rate), 0.93, 1);
  addReflection(left, wave, Math.round(0.19 * rate), 0.25, coefficient(rate, 780));
  addReflection(right, wave, Math.round(0.235 * rate), 0.22, coefficient(rate, 670));

  // The rushing tail thins as the shell recedes.
  let hiss = 0;
  let low = 0;
  for (let i = 0; i < left.length; i++) {
    const t = i / rate;
    hiss += (noise() - hiss) * 0.24;
    low += (hiss - low) * 0.045;
    const air = (hiss - low) * 0.07 * Math.min(1, t * 13) * (1 - t / 1.48) ** 2;
    left[i] += air * 0.92;
    right[i] += air;
  }
  normalize(left, right, 0.5);
  return buffer;
}

function makeBurst(ctx: BaseAudioContext, variant: number): AudioBuffer {
  const rate = ctx.sampleRate;
  const buffer = ctx.createBuffer(2, Math.round(rate * 3.05), rate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  const wave = impact(rate, 2900 + variant * 310, 7.8 + variant * 0.6);
  addReflection(left, wave, 0, 1, 1);
  addReflection(right, wave, Math.round(0.0003 * rate), 0.94, 1);

  // Asymmetric reflections grow softer and darker with distance.
  const reflections = [
    { at: 0.15, gain: 0.42, cutoff: 1250, pan: 0.24 },
    { at: 0.31, gain: 0.34, cutoff: 880, pan: 0.68 },
    { at: 0.51, gain: 0.26, cutoff: 620, pan: 0.42 },
    { at: 0.77, gain: 0.19, cutoff: 430, pan: 0.75 },
    { at: 1.07, gain: 0.12, cutoff: 320, pan: 0.27 },
    { at: 1.4, gain: 0.07, cutoff: 230, pan: 0.56 },
    { at: 1.83, gain: 0.04, cutoff: 170, pan: 0.45 },
  ];
  for (const { at, gain, cutoff, pan } of reflections) {
    const time = at * (1 + variant * 0.045);
    const filter = coefficient(rate, cutoff);
    addReflection(left, wave, Math.round(time * rate), gain * pan, filter);
    addReflection(right, wave, Math.round((time + 0.019) * rate), gain * (1 - pan), filter);
  }
  addEmbers(left, right, rate);
  normalize(left, right, 0.87);
  return buffer;
}

function makeWhistle(ctx: BaseAudioContext, variant: number): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.round(rate * 1.5);
  const buffer = ctx.createBuffer(2, length, rate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    const pan = channel === 0 ? 1 : 0.94;
    const startHz = 560 + variant * 80;
    let phase = 0;
    let breath = 0;
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      // The whistle climbs fast, then levels off as the shell coasts.
      const freq = Math.min(2850, startHz * Math.exp(t * 1.05));
      const vibrato = 1 + 0.011 * Math.sin(Math.PI * 2 * (5.4 + variant * 0.7) * t);
      phase += (Math.PI * 2 * freq * vibrato) / rate;
      const tone = Math.sin(phase) * 0.6 + Math.sin(phase * 2) * 0.26 + Math.sin(phase * 3) * 0.09;
      const white = noise();
      breath += (white - breath) * 0.32;
      const air = (white - breath) * 0.14;
      const attack = Math.min(1, t * 60);
      const fade = Math.min(1, (1.5 - t) * 5);
      data[i] = (tone + air) * attack * fade * pan;
    }
  }
  normalize(buffer.getChannelData(0), buffer.getChannelData(1), 0.34);
  return buffer;
}

function makeBoom(ctx: BaseAudioContext, variant: number): AudioBuffer {
  const rate = ctx.sampleRate;
  const buffer = ctx.createBuffer(2, Math.round(rate * 3.0), rate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  const wave = new Float32Array(left.length);
  const base = 105 + variant * 7;
  let phase = 0;
  let knock = 0;
  let rumble = 0;
  let rumbleLow = 0;
  for (let i = 0; i < wave.length; i++) {
    const t = i / rate;
    const white = noise();
    // The "d" of the duang: a short mid-range knock at the head.
    knock += (white - knock) * 0.55;
    const d = (white - knock) * Math.exp(-t * 110) * 0.75;
    // The "uang": a deep body whose pitch sags onto a sub tail.
    const freq = base * Math.exp(-t * 2.4) + 42;
    phase += (Math.PI * 2 * freq) / rate;
    const body =
      Math.sin(phase) * Math.exp(-t * 1.9) +
      Math.sin(phase * 1.52) * Math.exp(-t * 2.5) * 0.22 +
      Math.sin(phase * 2.31) * Math.exp(-t * 3.3) * 0.08;
    rumble += (white - rumble) * coefficient(rate, 130);
    rumbleLow += (rumble - rumbleLow) * coefficient(rate, 58);
    const thump = (rumble - rumbleLow) * Math.exp(-t * 1.5) * 0.3;
    wave[i] = d + body + thump;
  }
  addReflection(left, wave, 0, 1, 1);
  addReflection(right, wave, Math.round(0.0004 * rate), 0.93, 1);
  addReflection(left, wave, Math.round(0.21 * rate), 0.3, coefficient(rate, 520));
  addReflection(right, wave, Math.round(0.26 * rate), 0.27, coefficient(rate, 440));
  addReflection(left, wave, Math.round(0.48 * rate), 0.16, coefficient(rate, 300));
  addReflection(right, wave, Math.round(0.55 * rate), 0.14, coefficient(rate, 260));
  normalize(left, right, 0.87);
  return buffer;
}

export interface FireworkSoundSets {
  lifts: { rush: AudioBuffer[]; whistle: AudioBuffer[] };
  bursts: { crack: AudioBuffer[]; boom: AudioBuffer[] };
}

export function makeFireworkSounds(ctx: BaseAudioContext): FireworkSoundSets {
  return {
    lifts: {
      rush: Array.from({ length: 3 }, (_, i) => makeLift(ctx, i)),
      whistle: Array.from({ length: 3 }, (_, i) => makeWhistle(ctx, i)),
    },
    bursts: {
      crack: Array.from({ length: 4 }, (_, i) => makeBurst(ctx, i)),
      boom: Array.from({ length: 4 }, (_, i) => makeBoom(ctx, i)),
    },
  };
}
