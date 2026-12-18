import {
  COLOR_BY_ID,
  type ColorId,
  type Stroke,
  type StrokePoint,
  type StarKind,
} from '../firework/types';

type Tool = 'pen' | 'eraser';
type ChangeHandler = (hasStrokes: boolean) => void;

const DRAFT_KEY = 'hanabi.demo.draft.v1';

function cloneStrokes(strokes: Stroke[]): Stroke[] {
  return strokes.map((stroke) => ({
    ...stroke,
    points: stroke.points.map((point) => ({ ...point })),
  }));
}

// Shared links only carry drawings, so clamp the preset-only timing and density
// fields instead of trusting whatever the payload asks for.
function clampPresetFields(stroke: Stroke): Stroke {
  const next = { ...stroke };
  if (next.boost !== undefined) next.boost = Math.min(2, Math.max(1, Number(next.boost) || 1));
  if (next.sweep !== undefined) next.sweep = Math.min(1, Math.max(0, Number(next.sweep) || 0));
  if (next.delay !== undefined) next.delay = Math.min(1.5, Math.max(0, Number(next.delay) || 0));
  return next;
}

export class Editor {
  private readonly canvas: HTMLCanvasElement;
  private readonly shell: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly onChange: ChangeHandler;

  private strokes: Stroke[] = [];
  private history: Stroke[][] = [[]];
  private historyIndex = 0;

  private tool: Tool = 'pen';
  private color: ColorId = 'red';
  private kind: StarKind = 'kiku';
  private brushPx = 4.2;

  private drawing = false;
  private activePointer = -1;
  private activeStroke: Stroke | null = null;
  private eraseChanged = false;
  private lastClient: { x: number; y: number } | null = null;
  private frame = 0;

  private cssWidth = 1;
  private cssHeight = 1;
  private dpr = 1;
  private resizeObserver: ResizeObserver | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    shell: HTMLElement,
    stage: HTMLElement,
    onChange: ChangeHandler,
  ) {
    const ctx = canvas.getContext('2d', { alpha: true, desynchronized: true });
    if (!ctx) {
      throw new Error('Canvas 2D is unavailable');
    }
    this.canvas = canvas;
    this.shell = shell;
    this.stage = stage;
    this.ctx = ctx;
    this.onChange = onChange;

    this.bind();
    this.restoreDraft();
    this.observeLayout();
    this.updateHistoryButtons();
  }

  get hasStrokes(): boolean {
    return this.strokes.some((stroke) => stroke.points.length > 0);
  }

  get selectedColor(): ColorId {
    return this.color;
  }

  get selectedKind(): StarKind {
    return this.kind;
  }

  get brushWidth(): number {
    return this.brushPx;
  }

  get snapshot(): Stroke[] {
    return cloneStrokes(this.strokes);
  }

  setTool(tool: Tool): void {
    this.tool = tool;
    this.canvas.style.cursor = tool === 'eraser' ? 'cell' : 'crosshair';
  }

  setColor(color: ColorId): void {
    this.color = color;
  }

  setKind(kind: StarKind): void {
    this.kind = kind;
  }

  setWidth(px: number): void {
    this.brushPx = px;
  }

  undo(): void {
    if (this.historyIndex <= 0) return;
    this.historyIndex -= 1;
    this.strokes = cloneStrokes(this.history[this.historyIndex]);
    this.afterMutation();
  }

  redo(): void {
    if (this.historyIndex >= this.history.length - 1) return;
    this.historyIndex += 1;
    this.strokes = cloneStrokes(this.history[this.historyIndex]);
    this.afterMutation();
  }

  clear(): void {
    if (!this.strokes.length) return;
    this.strokes = [];
    this.pushHistory();
    this.afterMutation();
  }

  loadShared(strokes: Stroke[]): void {
    if (!Array.isArray(strokes) || !strokes.length) return;
    const valid = strokes.every(
      (stroke) =>
        Array.isArray(stroke.points) &&
        stroke.points.length > 0 &&
        stroke.points.every(
          (point) =>
            Number.isFinite(point.x) &&
            Number.isFinite(point.y) &&
            Math.abs(point.x) <= 1.2 &&
            Math.abs(point.y) <= 1.8,
        ) &&
        Boolean(COLOR_BY_ID[stroke.color]) &&
        Boolean(stroke.kind),
    );
    if (!valid) return;
    this.strokes = cloneStrokes(strokes).map(clampPresetFields);
    this.pushHistory();
    this.afterMutation();
  }

  addStrokes(strokes: Stroke[]): void {
    const incoming = cloneStrokes(strokes).filter((stroke) => stroke.points.length > 0);
    if (!incoming.length) return;
    this.strokes.push(...incoming);
    this.pushHistory();
    this.afterMutation();
  }

  getArtworkDataURL(): string {
    const width = 1080;
    const height = 1620;
    const off = document.createElement('canvas');
    off.width = width;
    off.height = height;
    const ctx = off.getContext('2d');
    if (!ctx) return '';
    const grad = ctx.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, '#f8f0e4');
    grad.addColorStop(0.5, '#efe3d2');
    grad.addColorStop(1, '#e7dbc9');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
    ctx.save();
    ctx.scale(width / this.cssWidth, height / this.cssHeight);
    for (const stroke of this.strokes) {
      this.paintStroke(ctx, stroke, false);
    }
    ctx.restore();
    return off.toDataURL('image/jpeg', 0.92);
  }

  private bind(): void {
    this.canvas.addEventListener('pointerdown', this.onPointerDown, { passive: false });
    this.canvas.addEventListener('pointermove', this.onPointerMove, { passive: false });
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerUp);
    this.canvas.addEventListener('pointerleave', (event) => {
      if (this.drawing && event.buttons === 0) this.onPointerUp(event);
    });
    this.canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  }

  private observeLayout(): void {
    let pending = 0;
    this.resizeObserver = new ResizeObserver(() => {
      if (pending) return;
      pending = requestAnimationFrame(() => {
        pending = 0;
        this.layout();
      });
    });
    this.resizeObserver.observe(this.stage);
    this.layout();
  }

  private layout(): void {
    const stageRect = this.stage.getBoundingClientRect();
    const style = getComputedStyle(this.stage);
    const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    const availableW = Math.max(120, stageRect.width - padX);
    const availableH = Math.max(160, stageRect.height - padY);
    let width = availableW;
    let height = width * 1.5;
    if (height > availableH) {
      height = availableH;
      width = height / 1.5;
    }
    width = Math.min(width, 460);
    height = width * 1.5;

    this.cssWidth = width;
    this.cssHeight = height;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);

    this.shell.style.width = `${width}px`;
    this.shell.style.height = `${height}px`;
    this.canvas.width = Math.max(1, Math.round(width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(height * this.dpr));
    this.redrawNow();
  }

  private eventToPoint(event: PointerEvent): StrokePoint {
    const rect = this.canvas.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const x = (px / rect.width) * 2 - 1;
    const y = 1.5 - (py / rect.height) * 3;
    return { x, y, w: this.currentWidthN };
  }

  private get currentWidthN(): number {
    return Math.max(0.0025, (this.brushPx / this.cssWidth) * 2);
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (this.activePointer !== -1) return;
    event.preventDefault();
    this.activePointer = event.pointerId;
    this.canvas.setPointerCapture(event.pointerId);
    this.lastClient = { x: event.clientX, y: event.clientY };

    if (this.tool === 'eraser') {
      this.drawing = true;
      this.eraseChanged = false;
      this.eraseAt(event);
      return;
    }

    this.drawing = true;
    const point = this.eventToPoint(event);
    this.activeStroke = {
      points: [point],
      color: this.color,
      kind: this.kind,
      width: this.currentWidthN,
    };
    this.requestRedraw();
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (!this.drawing || event.pointerId !== this.activePointer) return;
    event.preventDefault();

    if (this.tool === 'eraser') {
      this.eraseAt(event);
      return;
    }

    const stroke = this.activeStroke;
    if (!stroke) return;
    const events = event.getCoalescedEvents?.() ?? [event];
    for (const payload of events) {
      const point = this.eventToPoint(payload);
      const last = stroke.points[stroke.points.length - 1];
      if (!last) {
        stroke.points.push(point);
        continue;
      }
      const dx = (point.x - last.x) * this.cssWidth * 0.5;
      const dy = (point.y - last.y) * this.cssHeight / 3;
      const distance = Math.hypot(dx, dy);
      if (distance < 0.7) continue;

      const base = this.currentWidthN;
      const pressure = payload.pressure > 0 && payload.pointerType !== 'mouse' ? payload.pressure : 0.5;
      const speedFactor = Math.max(0.62, Math.min(1.35, 1.35 - distance / 34));
      const pressureFactor = 0.78 + pressure * 0.44;
      point.w = base * speedFactor * pressureFactor;
      stroke.points.push(point);
    }
    this.lastClient = { x: event.clientX, y: event.clientY };
    this.requestRedraw();
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointer) return;
    if (this.canvas.hasPointerCapture(event.pointerId)) {
      this.canvas.releasePointerCapture(event.pointerId);
    }
    this.activePointer = -1;
    this.lastClient = null;

    if (this.tool === 'eraser') {
      this.drawing = false;
      if (this.eraseChanged) {
        this.eraseChanged = false;
        this.pushHistory();
        this.afterMutation();
      }
      return;
    }

    const stroke = this.activeStroke;
    this.activeStroke = null;
    this.drawing = false;
    if (!stroke) return;
    if (stroke.points.length === 1) {
      const p = stroke.points[0];
      stroke.points.push({ x: p.x + 0.0005, y: p.y + 0.0005, w: p.w });
    }
    this.strokes.push(stroke);
    this.pushHistory();
    this.afterMutation();
  };

  private eraseAt(event: PointerEvent): void {
    const point = this.eventToPoint(event);
    const radius = this.currentWidthN * 2.1;
    let removed = false;
    this.strokes = this.strokes.filter((stroke) => {
      const hit = stroke.points.some((p) => {
        const d = Math.hypot(p.x - point.x, p.y - point.y);
        return d < radius + p.w * 0.7;
      });
      if (hit) removed = true;
      return !hit;
    });
    if (removed) {
      this.eraseChanged = true;
      this.requestRedraw();
      this.onChange(this.hasStrokes);
    }
  }

  private pushHistory(): void {
    this.history = this.history.slice(0, this.historyIndex + 1);
    this.history.push(cloneStrokes(this.strokes));
    if (this.history.length > 72) {
      this.history.shift();
    }
    this.historyIndex = this.history.length - 1;
    this.updateHistoryButtons();
  }

  private afterMutation(): void {
    this.redrawNow();
    this.updateHistoryButtons();
    this.saveDraft();
    this.onChange(this.hasStrokes);
  }

  private updateHistoryButtons(): void {
    const undo = document.getElementById('undoBtn') as HTMLButtonElement | null;
    const redo = document.getElementById('redoBtn') as HTMLButtonElement | null;
    if (undo) undo.disabled = this.historyIndex <= 0;
    if (redo) redo.disabled = this.historyIndex >= this.history.length - 1;
  }

  private requestRedraw(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.redrawNow();
    });
  }

  private redrawNow(): void {
    const { ctx, canvas } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    for (const stroke of this.strokes) {
      this.paintStroke(ctx, stroke, false);
    }
    if (this.activeStroke && this.tool === 'pen') {
      this.paintStroke(ctx, this.activeStroke, true);
    }
  }

  private paintStroke(ctx: CanvasRenderingContext2D, stroke: Stroke, active: boolean): void {
    const points = stroke.points;
    if (!points.length) return;
    const color = COLOR_BY_ID[stroke.color]?.hex ?? '#ff4b3e';
    const toX = (x: number) => ((x + 1) / 2) * this.cssWidth;
    const toY = (y: number) => ((1.5 - y) / 3) * this.cssHeight;

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (stroke.mode === 'dots') {
      ctx.fillStyle = color;
      ctx.globalAlpha = active ? 0.96 : 0.88;
      for (const p of points) {
        const r = Math.max(0.6, (p.w / 2) * this.cssWidth);
        ctx.beginPath();
        ctx.arc(toX(p.x), toY(p.y), r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      return;
    }

    if (points.length === 1) {
      const p = points[0];
      const r = Math.max(1, (p.w / 2) * this.cssWidth);
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.88;
      ctx.beginPath();
      ctx.arc(toX(p.x), toY(p.y), r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      return;
    }

    // Ink bleed: a wide, faint pass underneath the crisp core.
    for (let pass = 0; pass < 2; pass += 1) {
      ctx.beginPath();
      for (let i = 1; i < points.length; i += 1) {
        const prev = points[i - 1];
        const curr = points[i];
        const width = ((prev.w + curr.w) * 0.5 * this.cssWidth) / 2;
        ctx.beginPath();
        ctx.moveTo(toX(prev.x), toY(prev.y));
        ctx.lineTo(toX(curr.x), toY(curr.y));
        ctx.lineWidth = Math.max(1, width * (pass === 0 ? 2.2 : 1));
        ctx.strokeStyle = color;
        ctx.globalAlpha = pass === 0 ? (active ? 0.12 : 0.1) : active ? 0.92 : 0.86;
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  private saveDraft(): void {
    try {
      localStorage.setItem(
        DRAFT_KEY,
        JSON.stringify({
          version: 1,
          color: this.color,
          kind: this.kind,
          strokes: this.strokes,
        }),
      );
    } catch {
      // Storage can be unavailable in private mode; drawing still works.
    }
  }

  private restoreDraft(): void {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        version?: number;
        strokes?: Stroke[];
        color?: ColorId;
        kind?: StarKind;
      };
      if (parsed.version !== 1 || !Array.isArray(parsed.strokes)) return;
      if (parsed.color && COLOR_BY_ID[parsed.color]) this.color = parsed.color;
      if (parsed.kind) this.kind = parsed.kind;
      if (parsed.strokes.length) {
        this.strokes = cloneStrokes(parsed.strokes);
        this.pushHistory();
      }
    } catch {
      // Ignore malformed drafts.
    }
  }
}
