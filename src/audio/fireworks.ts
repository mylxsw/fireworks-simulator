// Original synthesis for open-air fireworks. A real shell reads as a short
// hollow launch knock, then — after the flash — a punchy, drum-like boom:
// a decaying low oscillation with overtones, not noise. Echoes are discrete
// repeats of that whole boom, and crackle stars add a fine sizzle.
const coefficient = (rate: number, hz: number): number => 1 - Math.exp(-2 * Math.PI * hz / rate);
const noise = (): number => Math.random() * 2 - 1;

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
  for (let i = 0; i < 90; i++) {
    const t = 0.14 + Math.random() ** 1.5 * 2.6;
    const start = Math.round(t * rate);
    const decay = 70 + Math.random() * 110;
    const pan = 0.15 + Math.random() * 0.7;
    const gain = (0.004 + Math.random() * 0.016) * Math.exp(-t * 0.7);
    let low = 0;
    for (let j = 0; j < Math.ceil(rate * 0.045); j++) {
      const white = noise();
      low += (white - low) * 0.22;
      const time = j / rate;
      const pop = (white - low) * gain * Math.min(1, time * 1400) * Math.exp(-time * decay);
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

// The launch is a short, hollow knock — like a distant drum hit from the tube.
function makeThump(ctx: BaseAudioContext, variant: number): AudioBuffer {
  const rate = ctx.sampleRate;
  const buffer = ctx.createBuffer(2, Math.round(rate * 0.5), rate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  const wave = new Float32Array(left.length);
  let phase = 0;
  let knock = 0;
  let knockLow = 0;
  for (let i = 0; i < wave.length; i++) {
    const t = i / rate;
    const white = noise();
    knock += (white - knock) * coefficient(rate, 900);
    knockLow += (knock - knockLow) * coefficient(rate, 140);
    const thock = (knock - knockLow) * Math.exp(-t * 48) * 1.1;
    const freq = (82 + variant * 7) * Math.exp(-t * 10) + 42;
    phase += (Math.PI * 2 * freq) / rate;
    const body = Math.sin(phase) * Math.exp(-t * 16) * 1.2 + Math.sin(phase * 2.05) * Math.exp(-t * 26) * 0.3;
    wave[i] = thock + body;
  }
  addReflection(left, wave, 0, 1, 1);
  addReflection(right, wave, Math.round(0.0003 * rate), 0.94, 1);
  addReflection(left, wave, Math.round(0.03 * rate), 0.25, coefficient(rate, 300));
  addReflection(right, wave, Math.round(0.036 * rate), 0.22, coefficient(rate, 260));
  normalize(left, right, 0.5);
  return buffer;
}

// A rocket whistle: a raspy tone that climbs and warbles, never a clean sine.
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
      const freq = Math.min(2900, startHz * Math.exp(t * 0.9));
      const vibrato = 1 + 0.028 * Math.sin(Math.PI * 2 * (6.8 + variant) * t);
      phase += (Math.PI * 2 * freq * vibrato) / rate;
      const tone =
        Math.sin(phase) * 0.55 +
        Math.sin(phase * 2) * 0.3 +
        Math.sin(phase * 3) * 0.18 +
        Math.sin(phase * 4.13) * 0.09;
      const warble = 1 + 0.22 * Math.sin(Math.PI * 2 * (8.5 + variant * 0.5) * t);
      const white = noise();
      breath += (white - breath) * 0.5;
      const rasp = (white - breath) * 0.16;
      const attack = Math.min(1, t * 45);
      const fade = Math.min(1, (1.5 - t) * 4);
      data[i] = (tone * warble + rasp) * attack * fade * pan;
    }
  }
  normalize(buffer.getChannelData(0), buffer.getChannelData(1), 0.34);
  return buffer;
}

// The break of a distant shell: a crisp crack, then a drum-like boom whose
// pitch sags slightly — a decaying oscillation, roughened by a little air.
function makeAerialWave(
  rate: number,
  variant: number,
  crack: number,
  body: number,
): Float32Array {
  const length = Math.round(rate * 3.6);
  const wave = new Float32Array(length);
  const boomHz = 96 + variant * 7;
  let phase = 0;
  let edge = 0;
  let mid = 0;
  let low = 0;
  let sub = 0;
  for (let i = 0; i < length; i++) {
    const t = i / rate;
    const white = noise();
    // Distance-muffled crack: short, slightly dull, over by 100 ms.
    edge += (white - edge) * coefficient(rate, 2600);
    mid += (edge - mid) * coefficient(rate, 700);
    const crackN = (edge - mid) * Math.exp(-t * 55) * crack * 0.55;
    low += (white - low) * coefficient(rate, 140);
    const bodyNoise = low * Math.exp(-t * 2.4) * body * 0.42;
    sub += (low - sub) * coefficient(rate, 48);
    const subNoise = (low - sub) * Math.exp(-t * 1.5) * body * 0.7;
    // The boom itself: a sagging fundamental with drum-like overtones.
    const freq = boomHz * Math.exp(-t * 1.1) + 44;
    phase += (Math.PI * 2 * freq) / rate;
    const fundamental = Math.sin(phase) * Math.exp(-t * 2.6) * body * 1.45;
    const overtone1 = Math.sin(phase * 1.5) * Math.exp(-t * 3.2) * body * 0.5;
    const overtone2 = Math.sin(phase * 2.23) * Math.exp(-t * 4.2) * body * 0.22;
    wave[i] =
      Math.min(1, t * 1600) *
      (crackN + fundamental * (1 + 0.18 * low) + overtone1 + overtone2 + bodyNoise + subNoise);
  }
  return wave;
}

// Discrete echoes off buildings: each repeats the whole boom, softer and
// darker, the first one loud and near.
function addRollingEchoes(
  left: Float32Array,
  right: Float32Array,
  wave: Float32Array,
  rate: number,
  variant: number,
): void {
  const echoes = [
    { at: 0.24, gain: 0.5, cutoff: 1500, pan: 0.6 },
    { at: 0.52, gain: 0.36, cutoff: 950, pan: 0.32 },
    { at: 0.88, gain: 0.26, cutoff: 600, pan: 0.7 },
    { at: 1.3, gain: 0.17, cutoff: 380, pan: 0.38 },
    { at: 1.8, gain: 0.11, cutoff: 250, pan: 0.62 },
    { at: 2.4, gain: 0.06, cutoff: 160, pan: 0.4 },
  ];
  for (const { at, gain, cutoff, pan } of echoes) {
    const time = at * (1 + variant * 0.05);
    const filter = coefficient(rate, cutoff);
    addReflection(left, wave, Math.round(time * rate), gain * pan, filter);
    addReflection(right, wave, Math.round((time + 0.013) * rate), gain * (1 - pan), filter);
  }
}

function makeAerialBurst(
  ctx: BaseAudioContext,
  variant: number,
  opts: { crack: number; body: number },
): AudioBuffer {
  const rate = ctx.sampleRate;
  const buffer = ctx.createBuffer(2, Math.round(rate * 3.6), rate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  const wave = makeAerialWave(rate, variant, opts.crack, opts.body);
  addReflection(left, wave, 0, 1, 1);
  addReflection(right, wave, Math.round(0.0004 * rate), 0.93, 1);
  addRollingEchoes(left, right, wave, rate, variant);
  addEmbers(left, right, rate);
  normalize(left, right, 0.87);
  return buffer;
}

export interface FireworkSoundSets {
  lifts: { thump: AudioBuffer[]; whistle: AudioBuffer[] };
  bursts: { crack: AudioBuffer[]; boom: AudioBuffer[] };
}

export function makeFireworkSounds(ctx: BaseAudioContext): FireworkSoundSets {
  return {
    lifts: {
      thump: Array.from({ length: 3 }, (_, i) => makeThump(ctx, i)),
      whistle: Array.from({ length: 3 }, (_, i) => makeWhistle(ctx, i)),
    },
    bursts: {
      crack: Array.from({ length: 4 }, (_, i) => makeAerialBurst(ctx, i, { crack: 1, body: 1 })),
      boom: Array.from({ length: 4 }, (_, i) => makeAerialBurst(ctx, i, { crack: 0.25, body: 1.3 })),
    },
  };
}
