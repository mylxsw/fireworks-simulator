import './style.css';
import { Editor } from './editor/editor';
import { ShowAudio } from './audio/audio';
import { compileFirework } from './firework/compiler';
import { ShowSimulation } from './firework/simulation';
import { STAGED_SHOWS, buildShow, showPreviewStrokes, type StagedShow } from './firework/shows';
import { ShowRenderer } from './render/renderer';
import { BACKDROPS, DEFAULT_BACKDROP, type BackdropSpec } from './backdrops';
import {
  SHAPE_PRESETS,
  TEXT_FONTS,
  TEXT_LAYOUTS,
  TEXT_MAX_LINES,
  buildShapePreset,
  buildTextPreset,
  paintPreset,
  type ShapePreset,
  type TextFont,
  type TextLayout,
} from './presets';
import {
  COLOR_BY_ID,
  KINDS,
  PALETTE,
  TARGET_TIME,
  type ColorId,
  type FireworkSpec,
  type StarKind,
  type Stroke,
} from './firework/types';

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

const app = byId<HTMLDivElement>('app');
const drawScene = byId<HTMLElement>('drawScene');
const showScene = byId<HTMLElement>('showScene');
const stage = byId<HTMLElement>('stage');
const paperShell = byId<HTMLElement>('paperShell');
const paper = byId<HTMLCanvasElement>('paper');
const paperHint = byId<HTMLElement>('paperHint');
const swatches = byId<HTMLElement>('swatches');
const kinds = byId<HTMLElement>('kinds');
const cities = byId<HTMLElement>('cities');
const sizeRange = byId<HTMLInputElement>('sizeRange');
const sizeDot = byId<HTMLElement>('sizeDot');
const launchBtn = byId<HTMLButtonElement>('launchBtn');
const presetBtn = byId<HTMLButtonElement>('presetBtn');
const presetScrim = byId<HTMLElement>('presetScrim');
const presetSheet = byId<HTMLElement>('presetSheet');
const presetClose = byId<HTMLButtonElement>('presetClose');
const shapeGrid = byId<HTMLElement>('shapeGrid');
const showGrid = byId<HTMLElement>('showGrid');
const textPreview = byId<HTMLCanvasElement>('textPreview');
const textInput = byId<HTMLTextAreaElement>('textInput');
const fontChips = byId<HTMLElement>('fontChips');
const layoutChips = byId<HTMLElement>('layoutChips');
const quickTexts = byId<HTMLElement>('quickTexts');
const addTextBtn = byId<HTMLButtonElement>('addTextBtn');
const undoBtn = byId<HTMLButtonElement>('undoBtn');
const redoBtn = byId<HTMLButtonElement>('redoBtn');
const clearBtn = byId<HTMLButtonElement>('clearBtn');
const soundTop = byId<HTMLButtonElement>('soundTop');
const soundShow = byId<HTMLButtonElement>('soundShow');
const fx = byId<HTMLCanvasElement>('fx');
const backBtn = byId<HTMLButtonElement>('backBtn');
const showHint = byId<HTMLElement>('showHint');
const resultCard = byId<HTMLElement>('resultCard');
const resultMeta = byId<HTMLElement>('resultMeta');
const saveBtn = byId<HTMLButtonElement>('saveBtn');
const againBtn = byId<HTMLButtonElement>('againBtn');
const editBtn = byId<HTMLButtonElement>('editBtn');
const toastEl = byId<HTMLElement>('toast');

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const audio = new ShowAudio();
const sim = new ShowSimulation();

let renderer: ShowRenderer | null = null;
let rendererPromise: Promise<ShowRenderer | null> | null = null;
let currentSpec: FireworkSpec | null = null;
let scene: 'draw' | 'show' = 'draw';
let rafId = 0;
let lastFrame = 0;
let resultShown = false;
let toastTimer = 0;
let hintTimer = 0;
let launching = false;
let peakCanvas: HTMLCanvasElement | null = null;
let peakCaptured = false;
let currentBackdrop: BackdropSpec = DEFAULT_BACKDROP;
let appliedBackdrop: BackdropSpec = DEFAULT_BACKDROP;
let backdropRequest = 0;
let backdropTask: Promise<void> = Promise.resolve();

const PEAK_OFFSET = TARGET_TIME + 0.22;
const RESULT_REVEAL_AT = 0.8;

const swatchButtons = new Map<ColorId, HTMLButtonElement>();
const kindButtons = new Map<StarKind, HTMLButtonElement>();
const cityButtons = new Map<string, HTMLButtonElement>();
const fontButtons = new Map<TextFont, HTMLButtonElement>();
const layoutButtons = new Map<TextLayout, HTMLButtonElement>();
const shapePreviews: {
  preset: ShapePreset;
  canvas: HTMLCanvasElement;
}[] = [];

let presetTab: 'shapes' | 'text' | 'show' = 'shapes';
let textFont: TextFont = 'song';
let textLayout: TextLayout = 'row';
let textPreviewTimer = 0;
let textCache: { key: string; strokes: Stroke[] } | null = null;
let textComposing = false;

const TEXT_MAX_CHARS = 12;

function clampTextInput(): void {
  const source = textInput.value;
  let budget = TEXT_MAX_CHARS;
  const lines: string[] = [];
  const rawLines = source.split('\n');
  for (let i = 0; i < rawLines.length && i < TEXT_MAX_LINES; i += 1) {
    const chars = Array.from(rawLines[i]);
    const take = Math.min(chars.length, budget);
    lines.push(chars.slice(0, take).join(''));
    budget -= take;
    if (budget <= 0) break;
  }
  const next = lines.join('\n');
  if (next === source) return;
  const caret = textInput.selectionStart ?? next.length;
  textInput.value = next;
  const pos = Math.min(caret, next.length);
  textInput.setSelectionRange(pos, pos);
}

function autoSizeTextInput(): void {
  textInput.style.height = 'auto';
  textInput.style.height = `${Math.min(108, Math.max(42, textInput.scrollHeight))}px`;
}

function ensureRenderer(): Promise<ShowRenderer | null> {
  if (renderer) return Promise.resolve(renderer);
  if (!rendererPromise) {
    rendererPromise = ShowRenderer.create(fx)
      .then((instance) => {
        renderer = instance;
        return instance;
      })
      .catch((error: unknown) => {
        console.error(error);
        rendererPromise = null;
        return null;
      });
  }
  return rendererPromise;
}

function selectBackdrop(spec: BackdropSpec): void {
  if (spec.id === currentBackdrop.id) return;
  currentBackdrop = spec;
  syncCity(spec.id);
  const request = ++backdropRequest;
  backdropTask = (async () => {
    try {
      const instance = renderer ?? (await ensureRenderer());
      if (request !== backdropRequest) return;
      if (!instance) {
        currentBackdrop = appliedBackdrop;
        syncCity(appliedBackdrop.id);
        toast('这台设备暂时无法加载城市背景');
        return;
      }
      const ok = await instance.setBackdrop(spec);
      if (!ok) {
        if (request !== backdropRequest) return;
        currentBackdrop = appliedBackdrop;
        syncCity(appliedBackdrop.id);
        toast('背景加载失败，请再试一次');
        return;
      }
      appliedBackdrop = spec;
      if (request !== backdropRequest) return;
      toast(`已切换到${spec.name}，发射后看看`, 2000);
    } catch (error) {
      console.error(error);
      if (request !== backdropRequest) return;
      currentBackdrop = appliedBackdrop;
      syncCity(appliedBackdrop.id);
      toast('背景加载失败，请再试一次');
    }
  })();
}

function toast(message: string, duration = 2200): void {
  toastEl.textContent = message;
  toastEl.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('is-visible');
  }, duration);
}

function hideToast(): void {
  window.clearTimeout(toastTimer);
  toastEl.classList.remove('is-visible');
}

function showHintFor(message: string, duration = 2600): void {
  if (resultShown) return;
  showHint.textContent = message;
  showHint.classList.add('is-visible');
  window.clearTimeout(hintTimer);
  hintTimer = window.setTimeout(() => {
    showHint.classList.remove('is-visible');
  }, duration);
}

function syncColor(color: ColorId): void {
  for (const [id, button] of swatchButtons) {
    const active = id === color;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-checked', String(active));
  }
  const palette = COLOR_BY_ID[color];
  sizeDot.style.color = palette.hex;
  refreshShapePreviews();
}

function syncKind(kind: StarKind): void {
  for (const [id, button] of kindButtons) {
    const active = id === kind;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-checked', String(active));
  }
  refreshShapePreviews();
}

function refreshShapePreviews(): void {
  for (const item of shapePreviews) {
    const ctx = item.canvas.getContext('2d');
    if (!ctx) continue;
    ctx.clearRect(0, 0, item.canvas.width, item.canvas.height);
    paintPreset(
      ctx,
      buildShapePreset(item.preset.id, editor.selectedColor, editor.selectedKind),
      item.canvas.width,
      item.canvas.height,
    );
  }
}

function syncCity(id: string): void {
  for (const [key, button] of cityButtons) {
    const active = key === id;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-checked', String(active));
  }
}

function syncSize(): void {
  const t = Math.max(0, Math.min(1, (Number(sizeRange.value) - 1.2) / 7.8));
  sizeDot.style.setProperty('--dot-size', `${5 + t * 11}px`);
}

function syncSound(): void {
  for (const button of [soundTop, soundShow]) {
    button.classList.toggle('is-muted', !audio.enabled);
    button.setAttribute('aria-pressed', String(audio.enabled));
  }
}

function updateEditorState(hasStrokes: boolean): void {
  launchBtn.disabled = !hasStrokes;
  paperHint.classList.toggle('is-hidden', hasStrokes);
}

for (const color of PALETTE) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'swatch';
  button.setAttribute('role', 'radio');
  button.setAttribute('aria-label', color.name);
  button.style.setProperty('--swatch', color.hex);
  button.style.setProperty('--glow', color.glow);
  button.addEventListener('click', () => {
    editor.setColor(color.id);
    syncColor(color.id);
  });
  swatchButtons.set(color.id, button);
  swatches.appendChild(button);
}

for (const kind of KINDS) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'kind';
  button.setAttribute('role', 'radio');
  button.textContent = kind.name;
  button.title = kind.copy;
  button.addEventListener('click', () => {
    editor.setKind(kind.id);
    syncKind(kind.id);
  });
  kindButtons.set(kind.id, button);
  kinds.appendChild(button);
}

for (const backdrop of BACKDROPS) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'kind city';
  button.dataset.backdrop = backdrop.id;
  button.setAttribute('role', 'radio');
  button.setAttribute('aria-label', backdrop.name);
  button.title = backdrop.name;
  button.textContent = backdrop.shortName;
  button.addEventListener('click', () => selectBackdrop(backdrop));
  cityButtons.set(backdrop.id, button);
  cities.appendChild(button);
}

const editor = new Editor(paper, paperShell, stage, updateEditorState);

swatchButtons.get(editor.selectedColor)?.classList.add('is-active');
swatchButtons.get(editor.selectedColor)?.setAttribute('aria-checked', 'true');
kindButtons.get(editor.selectedKind)?.classList.add('is-active');
kindButtons.get(editor.selectedKind)?.setAttribute('aria-checked', 'true');
syncColor(editor.selectedColor);
syncKind(editor.selectedKind);
syncCity(currentBackdrop.id);
syncSize();
updateEditorState(editor.hasStrokes);
syncSound();
void ensureRenderer();

sizeRange.addEventListener('input', () => {
  editor.setWidth(Number(sizeRange.value));
  syncSize();
});

document.querySelectorAll<HTMLButtonElement>('.paper-tool[data-tool]').forEach((button) => {
  button.addEventListener('click', () => {
    const tool = button.dataset.tool === 'eraser' ? 'eraser' : 'pen';
    editor.setTool(tool);
    document.querySelectorAll<HTMLButtonElement>('.paper-tool[data-tool]').forEach((item) => {
      item.classList.toggle('is-active', item === button);
    });
  });
});

undoBtn.addEventListener('click', () => editor.undo());
redoBtn.addEventListener('click', () => editor.redo());
clearBtn.addEventListener('click', () => editor.clear());

for (const font of TEXT_FONTS) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'preset-chip';
  button.textContent = font.name;
  button.addEventListener('click', () => {
    textFont = font.id;
    syncPresetChoices();
    scheduleTextPreview();
  });
  fontButtons.set(font.id, button);
  fontChips.appendChild(button);
}

for (const layout of TEXT_LAYOUTS) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'preset-chip';
  button.textContent = layout.name;
  button.addEventListener('click', () => {
    textLayout = layout.id;
    syncPresetChoices();
    scheduleTextPreview();
  });
  layoutButtons.set(layout.id, button);
  layoutChips.appendChild(button);
}

for (const preset of SHAPE_PRESETS) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'shape-card';
  card.setAttribute('aria-label', `添加${preset.name}模板`);

  const canvas = document.createElement('canvas');
  canvas.width = 120;
  canvas.height = 180;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    paintPreset(
      ctx,
      buildShapePreset(preset.id, editor.selectedColor, editor.selectedKind),
      canvas.width,
      canvas.height,
    );
  }

  const name = document.createElement('span');
  name.className = 'shape-name';
  name.textContent = preset.name;
  const hint = document.createElement('span');
  hint.className = 'shape-hint';
  hint.textContent = preset.hint;

  card.append(canvas, name, hint);
  card.addEventListener('click', () => addShapeToCanvas(preset));
  shapePreviews.push({ preset, canvas });
  shapeGrid.appendChild(card);
}

for (const show of STAGED_SHOWS) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'shape-card';
  card.setAttribute('aria-label', `播放${show.name}`);

  const canvas = document.createElement('canvas');
  canvas.width = 120;
  canvas.height = 180;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    paintPreset(ctx, showPreviewStrokes(show), canvas.width, canvas.height);
  }

  const name = document.createElement('span');
  name.className = 'shape-name';
  name.textContent = show.name;
  const hint = document.createElement('span');
  hint.className = 'shape-hint';
  hint.textContent = show.hint;

  card.append(canvas, name, hint);
  card.addEventListener('click', () => {
    closePreset();
    // The canvas is about to be hidden, so the sheet's trigger must not keep focus.
    (document.activeElement as HTMLElement | null)?.blur();
    void playStagedShow(show);
  });
  showGrid.appendChild(card);
}

for (const value of ['新年快乐', '生日快乐', '平安喜乐', 'LOVE', '心想事成']) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'quick-text';
  button.textContent = value;
  button.addEventListener('click', () => {
    textInput.value = value;
    autoSizeTextInput();
    scheduleTextPreview();
  });
  quickTexts.appendChild(button);
}

syncPresetChoices();
autoSizeTextInput();

presetBtn.addEventListener('click', () => openPreset());
presetClose.addEventListener('click', closePreset);
presetScrim.addEventListener('click', closePreset);
addTextBtn.addEventListener('click', addTextToCanvas);
textInput.addEventListener('input', () => {
  if (!textComposing) clampTextInput();
  autoSizeTextInput();
  scheduleTextPreview();
});
textInput.addEventListener('compositionstart', () => {
  textComposing = true;
});
textInput.addEventListener('compositionend', () => {
  textComposing = false;
  clampTextInput();
  autoSizeTextInput();
  scheduleTextPreview();
});
textInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    addTextToCanvas();
  }
});

document.querySelectorAll<HTMLButtonElement>('.preset-tab').forEach((button) => {
  button.addEventListener('click', () => {
    const tab = button.dataset.presetTab;
    setPresetTab(tab === 'text' ? 'text' : tab === 'show' ? 'show' : 'shapes');
  });
});

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && presetSheet.classList.contains('is-open')) {
    event.preventDefault();
    closePreset();
  }
});

function syncPresetChoices(): void {
  for (const [id, button] of fontButtons) {
    const active = id === textFont;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  for (const [id, button] of layoutButtons) {
    const active = id === textLayout;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  }
}

function currentTextStrokes(): Stroke[] {
  const key = [
    textInput.value.trim(),
    textFont,
    textLayout,
    editor.selectedColor,
    editor.selectedKind,
  ].join('|');
  if (textCache?.key === key) return textCache.strokes;
  const strokes = buildTextPreset(
    textInput.value,
    textFont,
    textLayout,
    editor.selectedColor,
    editor.selectedKind,
  );
  textCache = { key, strokes };
  return strokes;
}

function renderTextPreview(): void {
  const ctx = textPreview.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, textPreview.width, textPreview.height);
  paintPreset(ctx, currentTextStrokes(), textPreview.width, textPreview.height);
}

function scheduleTextPreview(): void {
  window.clearTimeout(textPreviewTimer);
  textPreviewTimer = window.setTimeout(renderTextPreview, 50);
}

function setPresetTab(tab: 'shapes' | 'text' | 'show'): void {
  presetTab = tab;
  document.querySelectorAll<HTMLButtonElement>('.preset-tab').forEach((button) => {
    const active = button.dataset.presetTab === tab;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll<HTMLElement>('[data-preset-panel]').forEach((panel) => {
    panel.classList.toggle('is-active', panel.dataset.presetPanel === tab);
  });
  if (tab === 'text') {
    autoSizeTextInput();
    renderTextPreview();
  }
}

function openPreset(tab: 'shapes' | 'text' | 'show' = presetTab): void {
  hideToast();
  setPresetTab(tab);
  presetScrim.classList.add('is-open');
  presetSheet.classList.add('is-open');
  presetScrim.setAttribute('aria-hidden', 'false');
  presetSheet.setAttribute('aria-hidden', 'false');
  presetSheet.inert = false;
  window.requestAnimationFrame(() => presetClose.focus({ preventScroll: true }));
}

function closePreset(): void {
  if (!presetSheet.classList.contains('is-open')) return;
  presetSheet.classList.remove('is-open');
  presetScrim.classList.remove('is-open');
  presetScrim.setAttribute('aria-hidden', 'true');
  presetSheet.setAttribute('aria-hidden', 'true');
  presetSheet.inert = true;
  presetBtn.focus({ preventScroll: true });
}

function addShapeToCanvas(preset: ShapePreset): void {
  const strokes = buildShapePreset(preset.id, editor.selectedColor, editor.selectedKind);
  if (!strokes.length) return;
  editor.addStrokes(strokes);
  closePreset();
  toast(`${preset.name}已经加到画布，点「发射」看看`);
}

function addTextToCanvas(): void {
  const strokes = currentTextStrokes();
  if (!strokes.length) {
    toast('先写几个字，再放到天上');
    return;
  }
  editor.addStrokes(strokes);
  closePreset();
  toast('文字已经加到画布，点「发射」看看');
}

soundTop.addEventListener('click', async () => {
  const enabled = audio.toggle();
  syncSound();
  if (enabled) {
    await audio.unlock();
    toast('声音已开启');
  } else {
    toast('声音已关闭');
  }
});

soundShow.addEventListener('click', async () => {
  const enabled = audio.toggle();
  syncSound();
  if (enabled) {
    await audio.unlock();
    toast('声音已开启');
  }
});

function resultText(spec: FireworkSpec): string {
  const count = spec.stars.length;
  if (spec.title) {
    const shells = spec.centers?.length ?? 1;
    return `「${spec.title}」${shells} 发礼花连放，化作 ${count} 颗星，在${currentBackdrop.shortName}上空错落亮起。`;
  }
  if (spec.colorCount > 1) {
    return `画布上的 ${spec.colorCount} 种颜色，化作 ${count} 颗星，在${currentBackdrop.shortName}上空错落亮起。`;
  }
  return `画布上的心意，化作 ${count} 颗星，在${currentBackdrop.shortName}上空停了一瞬。`;
}

function showResult(): void {
  if (!currentSpec || resultShown) return;
  resultShown = true;
  resultMeta.textContent = resultText(currentSpec);
  window.clearTimeout(hintTimer);
  showHint.classList.remove('is-visible');
  resultCard.classList.add('is-visible');
}

function capturePeak(): void {
  if (peakCaptured || !fx.width || !fx.height) return;
  if (!peakCanvas) {
    peakCanvas = document.createElement('canvas');
  }
  peakCanvas.width = fx.width;
  peakCanvas.height = fx.height;
  const ctx = peakCanvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, peakCanvas.width, peakCanvas.height);
  ctx.drawImage(fx, 0, 0);
  peakCaptured = true;
}

function startLoop(): void {
  if (rafId) cancelAnimationFrame(rafId);
  lastFrame = currentSpec?.title ? performance.now() : 0;
  rafId = requestAnimationFrame(tick);
}

function tick(now: number): void {
  if (now < lastFrame) {
    rafId = requestAnimationFrame(tick);
    return;
  }
  const delta = lastFrame ? (now - lastFrame) / 1000 : 1 / 60;
  lastFrame = now;
  sim.update(delta);
  renderer?.render(sim);

  if (currentSpec) {
    if (!peakCaptured && sim.time >= currentSpec.burstTime + (currentSpec.peakDelay ?? PEAK_OFFSET)) {
      capturePeak();
    }
    if (!resultShown && sim.time >= currentSpec.duration - RESULT_REVEAL_AT) {
      showResult();
    }
    if (resultShown && sim.time >= currentSpec.duration - RESULT_REVEAL_AT + 0.25 && !sim.smoke.length) {
      rafId = 0;
      lastFrame = 0;
      return;
    }
  }
  rafId = requestAnimationFrame(tick);
}

function playAudio(spec: FireworkSpec): void {
  audio.playShow(
    spec.burstTime,
    spec.satellites.map((satellite) => satellite.delay),
    spec.coastTime,
    spec.centers?.slice(1).map((center) => center.delay),
    true,
    spec.title ? 0 : undefined,
  );
}

async function playSpec(spec: FireworkSpec): Promise<void> {
  if (launching) return;
  launching = true;
  const unlock = audio.unlock();
  const instance = renderer ?? (await ensureRenderer());
  if (!instance) {
    launching = false;
    toast('这台设备暂时无法启动 WebGL2 夜空');
    return;
  }
  await backdropTask;
  renderer = instance;
  currentSpec = spec;
  resultShown = false;
  peakCaptured = false;
  hideToast();
  scene = 'show';
  app.dataset.scene = 'show';
  drawScene.setAttribute('aria-hidden', 'true');
  showScene.setAttribute('aria-hidden', 'false');
  resultCard.classList.remove('is-visible');
  if (spec.title) audio.prepareSounds();
  instance.resize();
  sim.start(spec, reducedMotion, currentBackdrop.launchY);
  instance.render(sim);
  startLoop();
  showHintFor('烟花正在升空，抬头看');
  void unlock.then(() => {
    if (scene === 'show' && !resultShown) playAudio(spec);
  });
  launching = false;
}

async function launch(): Promise<void> {
  if (launching) return;
  if (!editor.hasStrokes) {
    toast('先画点什么，再发射');
    return;
  }
  let spec: FireworkSpec;
  try {
    spec = compileFirework(editor.snapshot);
  } catch {
    toast('画布还是空的，先画一笔');
    return;
  }
  await playSpec(spec);
}

async function playStagedShow(show: StagedShow): Promise<void> {
  let spec: FireworkSpec;
  try {
    // The desktop editor keeps a portrait canvas even in a wide window.
    spec = buildShow(show, undefined, { aspect: fx.clientWidth / Math.max(1, fx.clientHeight) });
  } catch (error) {
    console.error(error);
    toast('这套演出暂时放不出来');
    return;
  }
  await playSpec(spec);
}

function replay(): void {
  if (!currentSpec || scene !== 'show') return;
  hideToast();
  resultShown = false;
  peakCaptured = false;
  resultCard.classList.remove('is-visible');
  sim.start(currentSpec, reducedMotion, currentBackdrop.launchY);
  renderer?.resize();
  startLoop();
  showHintFor('再放一发');
  void audio.unlock().then(() => {
    if (scene === 'show' && !resultShown && currentSpec) playAudio(currentSpec);
  });
}

function goDraw(): void {
  if (scene === 'draw') return;
  hideToast();
  scene = 'draw';
  app.dataset.scene = 'draw';
  drawScene.setAttribute('aria-hidden', 'false');
  showScene.setAttribute('aria-hidden', 'true');
  resultShown = false;
  resultCard.classList.remove('is-visible');
  showHint.classList.remove('is-visible');
  window.clearTimeout(hintTimer);
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
  lastFrame = 0;
  audio.stopShow();
  updateEditorState(editor.hasStrokes);
}

async function savePhoto(): Promise<void> {
  if (!currentSpec) return;
  const source = peakCanvas ?? fx;
  try {
    const blob = await new Promise<Blob | null>((resolve) => {
      source.toBlob((value) => resolve(value), 'image/png');
    });
    if (!blob) {
      toast('保存失败，请再试一次');
      return;
    }
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `hanabi-${Date.now()}.png`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 3000);
    toast('照片已保存');
  } catch {
    toast('保存失败，请再试一次');
  }
}

launchBtn.addEventListener('click', () => {
  void launch();
});
backBtn.addEventListener('click', goDraw);
editBtn.addEventListener('click', goDraw);
againBtn.addEventListener('click', replay);
saveBtn.addEventListener('click', () => {
  void savePhoto();
});

fx.addEventListener('pointerdown', () => {
  if (scene === 'show' && resultShown) replay();
});

window.addEventListener('beforeunload', () => {
  audio.dispose();
  renderer?.dispose();
});

if ((import.meta as { env?: { DEV?: boolean } }).env?.DEV) {
  (window as unknown as Record<string, unknown>).__hanabi = {
    sim,
    editor,
    getRenderer: () => renderer,
    getSpec: () => currentSpec,
    isPeakCaptured: () => peakCaptured,
  };
}
