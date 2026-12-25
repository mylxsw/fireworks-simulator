import catalog from '../shared/firework-catalog.json' with { type: 'json' };

const PAGE_INTERVAL = 3.25;
const FINAL_PAGE_HOLD = 3.15;

// One launch per member. The remaining offsets only relight that shell.
export function planBlessings(settings, waiting, screenCounts = []) {
  const { scale, petals, finale, smart, repeats } = settings;
  const size = !settings.together || scale === 3 ? 1 : settings.size;
  const count = Math.min(size, waiting);
  const stages = smart ? Math.min(repeats, waiting >= 5 ? 1 : waiting >= 3 ? 2 : 3) : repeats;
  const offsets = stages === 3 ? [0, 1.85, 3.85] : stages === 2 ? [0, 2] : [0];
  const flight = count === 1 ? catalog.timing.singleBlessingAscent : catalog.timing.defaultAscent;
  const beat = offsets.at(-1) + (stages === 1 ? 1.14 : 1.85);
  const pageOffsets = Array.from({ length: count }, (_, i) => screenCounts[i] > 1
    ? Array.from({ length: screenCounts[i] }, (_, page) => page * PAGE_INTERVAL)
    : []);
  let extension = 0;
  const bursts = pageOffsets.map((pages, i) => {
    const start = flight + i * beat + extension;
    if (pages.length) extension += pages.at(-1) + FINAL_PAGE_HOLD - beat;
    return start;
  });
  const finalPages = pageOffsets.at(-1);
  const tail = finalPages?.length ? finalPages.at(-1) + FINAL_PAGE_HOLD
    : offsets.at(-1) + (stages === 1 && count > 1 ? 2.58 : 3.15);
  return { bursts, offsets, scale, petals, finale, seconds: bursts.at(-1) + tail,
    ...(pageOffsets.some(pages => pages.length) ? { pageOffsets } : {}) };
}
