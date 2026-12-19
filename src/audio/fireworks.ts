// Original synthesis for open-air fireworks: a dull launch pop, a distant
// break with a deep chest thump, and discrete echoes rolling off buildings.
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

// A real mortar launch is a dull, chesty pop — mostly low energy that decays
// fast — followed by near silence while the shell coasts upward.
function makeThump(ctx: BaseAudioContext, variant: number): AudioBuffer {
  const rate = ctx.sampleRate;
  const buffer = ctx.createBuffer(2, Math.round(rate * 0.6), rate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  const wave = new Float32Array(left.length);
  let phase = 0;
  let low = 0;
  let sub = 0;
  let hiss = 0;
  for (let i = 0; i < wave.length; i++) {
    const t = i / rate;
    const white = noise();
    low += (white - low) * coefficient(rate, 320 + variant * 45);
    sub += (low - sub) * coefficient(rate, 80);
    const pop = (low - sub) * Math.exp(-t * 15) * 2.4;
    const freq = (98 + variant * 8) * Math.exp(-t * 8) + 40;
    phase += (Math.PI * 2 * freq) / rate;
    const body = Math.sin(phase) * Math.exp(-t * 10) * 0.75;
    hiss += (white - hiss) * 0.16;
    const air = hiss * 0.05 * Math.exp(-t * 4);
    wave[i] = pop + body + air;
  }
  addReflection(left, wave, 0, 1, 1);
  addReflection(right, wave, Math.round(0.0003 * rate), 0.94, 1);
  addReflection(left, wave, Math.round(0.028 * rate), 0.22, coefficient(rate, 260));
  addReflection(right, wave, Math.round(0.034 * rate), 0.2, coefficient(rate, 230));
  normalize(left, right, 0.5);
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

// The break of a distant shell: a band-limited crack, a deep chest thump and
// a body whose pitch sags, all filtered as if heard from a few hundred metres.
function makeAerialWave(
  rate: number,
  variant: number,
  crack: number,
  body: number,
): Float32Array {
  const length = Math.round(rate * 3.4);
  const wave = new Float32Array(length);
  const boomHz = 120 + variant * 9;
  let phase = 0;
  let edge = 0;
  let mid = 0;
  let low = 0;
  let sub = 0;
  for (let i = 0; i < length; i++) {
    const t = i / rate;
    const white = noise();
    // Distance muffle: the break stays dull instead of a bright slap.
    edge += (white - edge) * coefficient(rate, 1600 + variant * 100);
    mid += (edge - mid) * coefficient(rate, 400);
    low += (mid - low) * coefficient(rate, 105);
    sub += (low - sub) * coefficient(rate, 46);
    const breakCrack = (edge - mid) * Math.exp(-t * 26) * crack * 0.9;
    const chest = (mid - low) * Math.exp(-t * 2.0) * body * 1.7;
    const rumble = (low - sub) * Math.exp(-t * 1.35) * body * 2.3;
    const freq = boomHz * Math.exp(-t * 1.5) + 44;
    phase += (Math.PI * 2 * freq) / rate;
    const sag = Math.sin(phase) * Math.exp(-t * 1.8) * body * 0.55;
    wave[i] = Math.min(1, t * 1200) * (breakCrack + chest + rumble + sag);
  }
  return wave;
}

// Discrete echoes off buildings: each is the whole boom again, arriving
// softer and darker, rolling for a couple of seconds.
function addRollingEchoes(
  left: Float32Array,
  right: Float32Array,
  wave: Float32Array,
  rate: number,
  variant: number,
): void {
  const echoes = [
    { at: 0.17, gain: 0.5, cutoff: 950, pan: 0.62 },
    { at: 0.36, gain: 0.36, cutoff: 620, pan: 0.3 },
    { at: 0.6, gain: 0.26, cutoff: 420, pan: 0.72 },
    { at: 0.9, gain: 0.18, cutoff: 290, pan: 0.36 },
    { at: 1.28, gain: 0.12, cutoff: 200, pan: 0.6 },
    { at: 1.75, gain: 0.08, cutoff: 145, pan: 0.34 },
    { at: 2.3, gain: 0.05, cutoff: 105, pan: 0.58 },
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
  const buffer = ctx.createBuffer(2, Math.round(rate * 3.4), rate);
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
      boom: Array.from({ length: 4 }, (_, i) => makeAerialBurst(ctx, i, { crack: 0.22, body: 1.25 })),
    },
  };
}
