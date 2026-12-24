import catalog from '../shared/firework-catalog.json' with { type: 'json' };

// One launch per member. The remaining offsets only relight that shell.
export function planBlessings(settings, waiting) {
  const { scale, petals, finale, smart, repeats } = settings;
  const size = !settings.together || scale === 3 ? 1 : settings.size;
  const count = Math.min(size, waiting);
  const stages = smart ? Math.min(repeats, waiting >= 5 ? 1 : waiting >= 3 ? 2 : 3) : repeats;
  const offsets = stages === 3 ? [0, 1.85, 3.85] : stages === 2 ? [0, 2] : [0];
  const flight = count === 1 ? catalog.timing.singleBlessingAscent : catalog.timing.defaultAscent;
  const beat = offsets.at(-1) + (stages === 1 ? 1.14 : 1.85);
  const bursts = Array.from({ length: count }, (_, i) => flight + i * beat);
  return { bursts, offsets, scale, petals, finale, seconds: bursts.at(-1) + offsets.at(-1) + (stages === 1 && count > 1 ? 2.58 : 3.15) };
}
