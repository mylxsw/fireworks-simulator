import {
  COLOR_BY_ID,
  type ColorId,
  type StarKind,
  type Stroke,
  type StrokePoint,
} from './firework/types';

export type ShapeId = 'heart' | 'star' | 'wreath' | 'smile' | 'moon' | 'sparkle';

export interface ShapePreset {
  id: ShapeId;
  name: string;
  hint: string;
}

export const SHAPE_PRESETS: ShapePreset[] = [
  { id: 'heart', name: '心形', hint: '双层心跳' },
  { id: 'star', name: '星芒', hint: '五角星' },
  { id: 'wreath', name: '花环', hint: '环形礼赞' },
  { id: 'smile', name: '笑脸', hint: '今晚开心' },
  { id: 'moon', name: '弯月', hint: '月亮与星' },
  { id: 'sparkle', name: '闪星', hint: '四芒光' },
];

export type TextFont = 'song' | 'kai' | 'hei';
export type TextLayout = 'row' | 'column' | 'arc';

export interface TextFontOption {
  id: TextFont;
  name: string;
  family: string;
  weight: number;
}

export const TEXT_FONTS: TextFontOption[] = [
  {
    id: 'song',
    name: '宋体',
    family:
      '"Songti SC", "STSong", "Noto Serif SC", "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", serif',
    weight: 700,
  },
  {
    id: 'kai',
    name: '楷体',
    family:
      '"Kaiti SC", "STKaiti", "KaiTi", "Noto Serif SC", "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", serif',
    weight: 600,
  },
  {
    id: 'hei',
    name: '黑体',
    family:
      '"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif',
    weight: 700,
  },
];

export interface TextLayoutOption {
  id: TextLayout;
  name: string;
}

export const TEXT_LAYOUTS: TextLayoutOption[] = [
  { id: 'row', name: '横排' },
  { id: 'column', name: '竖排' },
  { id: 'arc', name: '弧形' },
];

const DOT_WIDTH = 0.013;
const TEXT_W = 640;
const TEXT_H = 960;
const DOT_STEPS = [5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 17, 19, 21];
const graphemeSegmenter =
  typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('zh', { granularity: 'grapheme' })
    : null;

function splitGraphemes(value: string): string[] {
  if (!value) return [];
  if (graphemeSegmenter) {
    return Array.from(graphemeSegmenter.segment(value), (part) => part.segment);
  }
  return Array.from(value);
}

function tokenizeRow(text: string): string[] {
  const tokens: string[] = [];
  let word = '';
  const flushWord = (): void => {
    if (!word) return;
    tokens.push(word);
    word = '';
  };
  for (const grapheme of splitGraphemes(text)) {
    if (/^[A-Za-z0-9]$/.test(grapheme)) {
      word += grapheme;
      continue;
    }
    if ((grapheme === "'" || grapheme === '’' || grapheme === '-') && word) {
      word += grapheme;
      continue;
    }
    flushWord();
    if (/^\s+$/.test(grapheme)) {
      const previous = tokens[tokens.length - 1];
      if (previous && /^\s+$/.test(previous)) tokens[tokens.length - 1] = previous + grapheme;
      else tokens.push(grapheme);
    } else {
      tokens.push(grapheme);
    }
  }
  flushWord();
  return tokens;
}

function point(x: number, y: number, w: number): StrokePoint {
  return { x, y, w };
}

function lineStroke(
  points: StrokePoint[],
  color: ColorId,
  kind: StarKind,
  width: number,
): Stroke {
  return {
    points: points.map((p) => ({ ...p, w: p.w || width })),
    color,
    kind,
    width,
  };
}

function dotStroke(points: StrokePoint[], color: ColorId, kind: StarKind): Stroke {
  return {
    points,
    color,
    kind,
    width: DOT_WIDTH,
    mode: 'dots',
  };
}

function circlePoints(
  cx: number,
  cy: number,
  radius: number,
  from: number,
  to: number,
  steps: number,
  width: number,
): StrokePoint[] {
  const points: StrokePoint[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const angle = from + ((to - from) * i) / steps;
    points.push(point(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius, width));
  }
  return points;
}

function buildHeart(color: ColorId, kind: StarKind): Stroke[] {
  const outer: StrokePoint[] = [];
  const inner: StrokePoint[] = [];
  const count = 160;
  for (let i = 0; i <= count; i += 1) {
    const t = (i / count) * Math.PI * 2;
    const hx = 16 * Math.sin(t) ** 3;
    const hy =
      13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    outer.push(point((hx / 17) * 0.82, (hy / 17) * 0.82 + 0.2, 0.026));
    inner.push(point((hx / 17) * 0.42, (hy / 17) * 0.42 + 0.2, 0.015));
  }
  return [
    lineStroke(outer, color, kind, 0.026),
    lineStroke(inner, 'gold', 'crackle', 0.015),
  ];
}

function buildStar(color: ColorId, kind: StarKind): Stroke[] {
  const points: StrokePoint[] = [];
  const cx = 0;
  const cy = 0.12;
  const outer = 0.8;
  const inner = 0.34;
  for (let i = 0; i <= 10; i += 1) {
    const angle = -Math.PI / 2 + (i / 10) * Math.PI * 2;
    const radius = i % 2 === 0 ? outer : inner;
    points.push(point(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius, 0.024));
  }
  const core = [
    point(cx, cy + 0.34, 0.012),
    point(cx, cy - 0.3, 0.012),
    point(cx - 0.22, cy, 0.012),
    point(cx + 0.22, cy, 0.012),
  ];
  return [
    lineStroke(points, color, kind, 0.024),
    dotStroke(core, 'gold', 'crackle'),
  ];
}

function buildWreath(color: ColorId, kind: StarKind): Stroke[] {
  const points: StrokePoint[] = [];
  const count = 180;
  for (let i = 0; i <= count; i += 1) {
    const angle = (i / count) * Math.PI * 2;
    const radius = 0.62 + Math.sin(angle * 5) * 0.045;
    points.push(point(Math.cos(angle) * radius, 0.14 + Math.sin(angle) * radius, 0.03));
  }
  const berries: StrokePoint[] = [];
  for (let i = 0; i < 12; i += 1) {
    const angle = (i / 12) * Math.PI * 2 + Math.PI / 12;
    berries.push(point(Math.cos(angle) * 0.43, 0.14 + Math.sin(angle) * 0.43, 0.016));
  }
  return [
    lineStroke(points, color, kind, 0.03),
    dotStroke(berries, 'gold', 'crackle'),
  ];
}

function buildSmile(color: ColorId, kind: StarKind): Stroke[] {
  const face = circlePoints(0, 0.14, 0.64, 0, Math.PI * 2, 160, 0.025);
  const smile = circlePoints(0, 0.08, 0.36, Math.PI * 0.18, Math.PI * 0.82, 40, 0.021);
  const eyes = [point(-0.23, 0.34, 0.022), point(0.23, 0.34, 0.022)];
  return [
    lineStroke(face, color, kind, 0.025),
    lineStroke(smile, color, kind, 0.021),
    dotStroke(eyes, 'gold', 'crackle'),
  ];
}

function buildMoon(color: ColorId, kind: StarKind): Stroke[] {
  const outer: StrokePoint[] = [];
  const inner: StrokePoint[] = [];
  const steps = 80;
  for (let i = 0; i <= steps; i += 1) {
    const angle = Math.PI * 0.42 + (i / steps) * Math.PI * 1.16;
    outer.push(point(Math.cos(angle) * 0.72, 0.18 + Math.sin(angle) * 0.72, 0.025));
  }
  for (let i = steps; i >= 0; i -= 1) {
    const angle = Math.PI * 0.56 + (i / steps) * Math.PI * 1.02;
    inner.push(point(0.26 + Math.cos(angle) * 0.64, 0.2 + Math.sin(angle) * 0.64, 0.025));
  }
  const stars = [
    point(0.62, 0.88, 0.014),
    point(0.82, 0.5, 0.012),
    point(0.7, 0.12, 0.01),
  ];
  return [
    lineStroke([...outer, ...inner], color, kind, 0.025),
    dotStroke(stars, 'gold', 'crackle'),
  ];
}

function buildSparkle(color: ColorId, kind: StarKind): Stroke[] {
  const points: StrokePoint[] = [];
  const outer = 0.82;
  const inner = 0.1;
  for (let i = 0; i <= 8; i += 1) {
    const angle = -Math.PI / 2 + (i / 8) * Math.PI * 2;
    const radius = i % 2 === 0 ? outer : inner;
    points.push(point(Math.cos(angle) * radius, 0.15 + Math.sin(angle) * radius, 0.018));
  }
  const trail = [
    point(-0.52, -0.62, 0.012),
    point(-0.4, -0.5, 0.012),
    point(0.62, -0.72, 0.01),
  ];
  return [
    lineStroke(points, color, kind, 0.018),
    dotStroke(trail, 'gold', 'crackle'),
  ];
}

export function buildShapePreset(id: ShapeId, color: ColorId, kind: StarKind): Stroke[] {
  switch (id) {
    case 'heart':
      return buildHeart(color, kind);
    case 'star':
      return buildStar(color, kind);
    case 'wreath':
      return buildWreath(color, kind);
    case 'smile':
      return buildSmile(color, kind);
    case 'moon':
      return buildMoon(color, kind);
    case 'sparkle':
      return buildSparkle(color, kind);
    default:
      return [];
  }
}

function fontFor(font: TextFont): TextFontOption {
  return TEXT_FONTS.find((item) => item.id === font) ?? TEXT_FONTS[0];
}

function textFont(ctx: CanvasRenderingContext2D, size: number, font: TextFont): void {
  const option = fontFor(font);
  ctx.font = `${option.weight} ${size}px ${option.family}`;
}

function stampText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number): void {
  ctx.fillText(text, x, y);
  ctx.strokeText(text, x, y);
}

const ROW_MAX_LINE_WIDTH = 440;
export const TEXT_MAX_LINES = 3;
const ROW_LINE_HEIGHT = 1.14;

function splitTextLines(text: string): string[] {
  const paragraphs = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  let breaksLeft = TEXT_MAX_LINES - paragraphs.length;

  return paragraphs.flatMap((paragraph) => {
    const lines: string[] = [];
    let start = 0;
    const punctuation = /[，、。．！？；：…,.!?;:]+[”’」』）】》〉)\]"']*/gu;
    for (const match of paragraph.matchAll(punctuation)) {
      if (breaksLeft <= 0) break;
      const end = match.index + match[0].length;
      if (end === paragraph.length || !paragraph.slice(start, match.index).trim()) continue;
      // Keep numeric separators inside values such as 3.14, 1,000 and 12:30.
      const insideNumber = /^[.,:．，：]$/.test(match[0])
        && /\p{Nd}$/u.test(paragraph.slice(0, match.index))
        && /^\p{Nd}/u.test(paragraph.slice(end));
      if (insideNumber) continue;
      lines.push(paragraph.slice(start, end).trim());
      start = end;
      breaksLeft -= 1;
    }
    lines.push(paragraph.slice(start).trim());
    return lines;
  });
}

function splitRowLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  font: TextFont,
): string[] {
  textFont(ctx, 100, font);
  const content = text.trim();
  if (!content) return [text];
  const total = ctx.measureText(content).width;
  if (total <= ROW_MAX_LINE_WIDTH) return [content];

  const tokens = tokenizeRow(content);
  const lineCount = Math.min(
    TEXT_MAX_LINES,
    Math.max(2, Math.ceil(total / ROW_MAX_LINE_WIDTH)),
  );
  if (tokens.length <= lineCount) {
    return tokens.map((token) => token.trim()).filter(Boolean);
  }

  const widths = tokens.map((token) => ctx.measureText(token).width);
  const prefix = [0];
  for (let i = 0; i < widths.length; i += 1) prefix.push(prefix[i] + widths[i]);
  const lineWidth = (start: number, end: number): number => {
    if (end <= start) return 0;
    let from = start;
    let to = end;
    while (from < to && /^\s$/.test(tokens[from])) from += 1;
    while (to > from && /^\s$/.test(tokens[to - 1])) to -= 1;
    return prefix[to] - prefix[from];
  };

  let best: number[] | null = null;
  let bestMax = Infinity;
  const cuts: number[] = [];
  const search = (start: number, remaining: number, maxSoFar: number): void => {
    if (maxSoFar >= bestMax) return;
    if (remaining === 1) {
      const width = lineWidth(start, tokens.length);
      const maxWidth = Math.max(maxSoFar, width);
      if (maxWidth < bestMax) {
        bestMax = maxWidth;
        best = [...cuts];
      }
      return;
    }
    const limit = tokens.length - (remaining - 1);
    for (let end = start + 1; end <= limit; end += 1) {
      cuts.push(end);
      search(end, remaining - 1, Math.max(maxSoFar, lineWidth(start, end)));
      cuts.pop();
    }
  };
  search(0, lineCount, 0);

  const boundaries = [0, ...(best ?? []), tokens.length];
  const lines: string[] = [];
  for (let i = 0; i < boundaries.length - 1; i += 1) {
    const line = tokens.slice(boundaries[i], boundaries[i + 1]).join('').trim();
    if (line) lines.push(line);
  }
  return lines.length ? lines : [content];
}

function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  font: TextFont,
  layout: TextLayout,
): void {
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#ffffff';
  ctx.lineJoin = 'round';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const paragraphs = splitTextLines(text);
  if (!paragraphs.length) return;

  if (layout === 'row') {
    const lines = paragraphs.length > 1 ? paragraphs : splitRowLines(ctx, paragraphs[0], font);
    textFont(ctx, 100, font);
    let maxWidth = 1;
    for (const line of lines) {
      maxWidth = Math.max(maxWidth, ctx.measureText(line).width);
    }
    const heightLimit = 820 / Math.max(1, lines.length * ROW_LINE_HEIGHT);
    const size = Math.max(40, Math.min(250, (560 / maxWidth) * 100, heightLimit));
    textFont(ctx, size, font);
    ctx.lineWidth = Math.max(3, size * 0.045);
    const step = size * ROW_LINE_HEIGHT;
    lines.forEach((line, index) => {
      const y = TEXT_H / 2 + (index - (lines.length - 1) / 2) * step;
      stampText(ctx, line, TEXT_W / 2, y);
    });
    return;
  }

  if (layout === 'column') {
    const columns = paragraphs.map((line) => splitGraphemes(line.replace(/\s+/g, '')));
    const longest = Math.max(1, ...columns.map((chars) => chars.length));
    const size = Math.max(
      48,
      Math.min(
        168,
        (740 / longest) * 0.92,
        780 / (longest * 1.08),
        560 / (columns.length * 1.18),
      ),
    );
    textFont(ctx, size, font);
    ctx.lineWidth = Math.max(3, size * 0.045);
    const gap = size * 1.18;
    const totalWidth = (columns.length - 1) * gap;
    columns.forEach((chars, index) => {
      const total = chars.length * size * 1.08;
      const top = TEXT_H / 2 - total / 2 + size * 0.54;
      const x = TEXT_W / 2 - totalWidth / 2 + index * gap;
      chars.forEach((char, i) => {
        stampText(ctx, char, x, top + i * size * 1.08);
      });
    });
    return;
  }

  const rows = paragraphs.map((line) => ({
    chars: splitGraphemes(line.replace(/\s+/g, '')),
  }));
  if (rows.length === 1) {
    const chars = rows[0].chars;
    const count = Math.max(1, chars.length);
    const size = count <= 4 ? 150 : count <= 7 ? 120 : 98;
    textFont(ctx, size, font);
    ctx.lineWidth = Math.max(3, size * 0.045);
    const cx = TEXT_W / 2;
    const cy = 820;
    const radius = 340;
    const total = count === 1 ? 0 : Math.min(2.0, count * 0.4);
    for (let i = 0; i < count; i += 1) {
      const angle = -Math.PI / 2 - total / 2 + (count === 1 ? 0 : (i / (count - 1)) * total);
      const x = cx + Math.cos(angle) * radius;
      const y = cy + Math.sin(angle) * radius;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle + Math.PI / 2);
      stampText(ctx, chars[i], 0, 0);
      ctx.restore();
    }
    return;
  }

  const longest = Math.max(1, ...rows.map((row) => row.chars.length));
  const size = Math.max(40, Math.min(150, 700 / (longest + 1.5)));
  textFont(ctx, size, font);
  ctx.lineWidth = Math.max(3, size * 0.045);
  const radius = 260;
  const arcs = rows.map((row) => {
    const count = Math.max(1, row.chars.length);
    const total = count === 1 ? 0 : Math.min(1.5, Math.max(0.7, count * 0.34));
    return { ...row, total, sag: radius * (1 - Math.cos(total / 2)) };
  });
  const sagMax = Math.max(0, ...arcs.map((arc) => arc.sag));
  const slot = size + sagMax + 20;
  const blockHeight = (arcs.length - 1) * slot + sagMax + size;
  const top = (TEXT_H - blockHeight) / 2 + size / 2;
  arcs.forEach((arc, row) => {
    const cy = top + row * slot + radius;
    arc.chars.forEach((char, index) => {
      const angle =
        -Math.PI / 2 -
        arc.total / 2 +
        (arc.chars.length === 1 ? 0 : (index / (arc.chars.length - 1)) * arc.total);
      const x = TEXT_W / 2 + Math.cos(angle) * radius;
      const y = cy + Math.sin(angle) * radius;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle + Math.PI / 2);
      stampText(ctx, char, 0, 0);
      ctx.restore();
    });
  });
}

function sampleDots(text: string, font: TextFont, layout: TextLayout, limit: number, fillDotBudget: boolean): StrokePoint[] {
  const canvas = document.createElement('canvas');
  canvas.width = TEXT_W;
  canvas.height = TEXT_H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  ctx.clearRect(0, 0, TEXT_W, TEXT_H);
  drawText(ctx, text, font, layout);
  const data = ctx.getImageData(0, 0, TEXT_W, TEXT_H).data;

  const sampleGrid = (step: number): StrokePoint[] => {
    const points: StrokePoint[] = [];
    const half = step / 2;
    for (let y = half; y < TEXT_H; y += step) {
      for (let x = half; x < TEXT_W; x += step) {
        const index = (Math.floor(y) * TEXT_W + Math.floor(x)) * 4;
        const alpha = data[index + 3] ?? 0;
        if (alpha < 110) continue;
        const r = data[index] ?? 0;
        const g = data[index + 1] ?? 0;
        const b = data[index + 2] ?? 0;
        const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const saturation = max === 0 ? 0 : (max - min) / max;
        if (luminance < 80 && saturation < 0.35) continue;
        points.push(
          point(
            (x / TEXT_W) * 2 - 1,
            1.5 - (y / TEXT_H) * 3,
            0.009 + (alpha / 255) * 0.007,
          ),
        );
      }
    }
    return points;
  };

  let last: StrokePoint[] = [];
  for (const step of fillDotBudget ? [2, 3, 4, ...DOT_STEPS] : DOT_STEPS) {
    const points = sampleGrid(step);
    if (points.length === limit || (!fillDotBudget && points.length < limit)) return points;
    if (points.length < limit) {
      // Use the closest denser grid so slider steps add points without duplicating them.
      if (!last.length) last = sampleGrid(1);
      break;
    }
    last = points;
  }
  if (!fillDotBudget || last.length <= limit) return last;
  const spacing = last.length / limit;
  return Array.from({ length: limit }, (_, index) => last[Math.floor((index + 0.5) * spacing)]);
}

export function buildTextPreset(
  text: string,
  font: TextFont,
  layout: TextLayout,
  color: ColorId,
  kind: StarKind,
  dotLimit = 1400,
  fillDotBudget = false,
): Stroke[] {
  const content = text.trim();
  if (!content) return [];
  const points = sampleDots(content, font, layout, dotLimit, fillDotBudget);
  if (!points.length) return [];
  return [dotStroke(points, color, kind)];
}

export function paintPreset(
  ctx: CanvasRenderingContext2D,
  strokes: Stroke[],
  width: number,
  height: number,
): void {
  const toX = (x: number) => ((x + 1) / 2) * width;
  const toY = (y: number) => ((1.5 - y) / 3) * height;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const stroke of strokes) {
    const color = COLOR_BY_ID[stroke.color]?.hex ?? '#ffb35c';
    if (!stroke.points.length) continue;

    if (stroke.mode === 'dots') {
      ctx.fillStyle = color;
      for (const p of stroke.points) {
        const radius = Math.max(0.5, (p.w / 2) * width);
        ctx.beginPath();
        ctx.arc(toX(p.x), toY(p.y), radius, 0, Math.PI * 2);
        ctx.fill();
      }
      continue;
    }

    ctx.strokeStyle = color;
    for (let i = 1; i < stroke.points.length; i += 1) {
      const prev = stroke.points[i - 1];
      const curr = stroke.points[i];
      const lineWidth = Math.max(0.8, ((prev.w + curr.w) * 0.5 * width) / 2);
      ctx.lineWidth = lineWidth;
      ctx.beginPath();
      ctx.moveTo(toX(prev.x), toY(prev.y));
      ctx.lineTo(toX(curr.x), toY(curr.y));
      ctx.stroke();
    }
  }
}
