import { LIKE_SHELL_LIMIT } from '../../shared/ambient.mjs';
import { CountdownScene, type Festival } from './new-year';
import { renderIdleCopy } from './idle-copy';
import './live.css';
import { AmbientFireworks } from './ambient-fireworks';
import { BACKDROPS, DEFAULT_BACKDROP, type BackdropSpec } from '../backdrops';
import { ShowAudio } from '../audio/audio';
import { LiveVoice, type LiveVoiceOptions } from './voice';
import { type BlessingTiming, combineLiveShows, compileFirework, liveTextBudget } from '../firework/compiler';
import {
  AMBIENT_STYLE_CATALOG,
  AMBIENT_STYLE_IDS,
  type AmbientStyleOption,
} from '../firework/ambient-styles';
import { buildShow, STAGED_SHOWS } from '../firework/shows';
import { ShowSimulation } from '../firework/simulation';
import { buildTextPreset, resolveTextFont } from '../presets';
import { ShowRenderer, type SkyLighting } from '../render/renderer';
import {
  COLOR_BY_ID,
  LIVE_PLAYBACK_TAIL,
  SHOW_DURATION,
  type ColorId,
  type FireworkSpec,
  type StarKind,
} from '../firework/types';

interface LiveRequest {
  id: string;
  user: string;
  text: string;
  screens?: string[][];
  createdAt: number;
  index: number;
  startedAt?: number;
  elapsed?: number;
  restartPending?: boolean;
  textDensity?: number;
  textFont?: string;
  /** Staged show id; danmaku requests carry text instead. */
  show?: string;
  mode?: 'single' | 'full';
  source?: string;
  automatic?: boolean;
  gift?: { name: string; count: number; style: 'single' | 'double' | 'triple' | 'special' | 'gala' };
  members?: LiveRequest[];
  timing?: BlessingTiming;
}

interface LiveCity {
  id: string;
  name: string;
}

interface WarmupEffect {
  text: string;
  /** Empty means the palette rotates automatically. */
  color: ColorId | '';
}

interface GuideEntry {
  trigger: string;
  effect: string;
}

interface LiveState extends SkyLighting {
  framing?: 'phone' | 'window';
  guide?: GuideEntry[];
  idleCopy?: { text: string; align: 'left' | 'center' | 'right' };
  festival?: Festival | null;
  serverNow?: number;
  settings?: { gap: number };
  paused: boolean;
  showNickname: boolean;
  soundEnabled: boolean;
  voice?: LiveVoiceOptions;
  textDensity: number;
  textFont: string;
  mainBrightness: number;
  ambientBrightness: number;
  pulseGeneration?: number;
  ambientCount: number;
  ambientInterval: number;
  ambientStyles: string[];
  ambientStyleCatalog: AmbientStyleOption[];
  sfx: string;
  city: string;
  cities: LiveCity[];
  nowPlaying: LiveRequest | null;
  queue: LiveRequest[];
  /** Staged shows waiting to play; they jump ahead of the danmaku queue. */
  shows: LiveRequest[];
  welcome?: { enabled: boolean };
  autoFireworksReady?: boolean;
  warmup: {
    enabled: boolean;
    ambient?: boolean;
    idleSeconds: number;
    effects: WarmupEffect[];
  };
}

type StateEvent = LiveState & { type: 'state' };
type WelcomeEvent = { type: 'welcome'; user: string | null; style?: string; effectId?: string; styleId?: string; durationMs: number };
type LiveEvent = { type: 'pulse'; styles: string[]; effectIds?: string[] } | StateEvent | WelcomeEvent | { type: 'play' } | { type: 'skip'; id: string } | { type: 'show' };

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

const app = byId<HTMLDivElement>('liveApp');
const fx = byId<HTMLCanvasElement>('liveFx');
const liveIdleText = byId<HTMLElement>('liveIdleText');
const liveNext = byId<HTMLElement>('liveNext');
const liveNow = byId<HTMLElement>('liveNow');
const liveNowUser = byId<HTMLElement>('liveNowUser');
const liveNowText = byId<HTMLElement>('liveNowText');
const liveNotice = byId<HTMLElement>('liveNotice');
const liveWelcome = byId<HTMLElement>('liveWelcome');
const liveAudioHint = byId<HTMLButtonElement>('liveAudioHint');

const params = new URLSearchParams(window.location.search);
const skyPreview = params.has('skyPreview');
const rehearsal = params.has('rehearsal');
const simulator = params.has('simulation');
const preview = simulator || params.get('preview') === '1' || rehearsal;
const urlToken = params.get('token');
if (urlToken) sessionStorage.setItem('hanabi-live-token', urlToken);
const token = urlToken ?? sessionStorage.getItem('hanabi-live-token') ?? '';
const voiceOutput = !preview && !skyPreview && params.get('voice') !== 'off';

const LIVE_COLORS: ColorId[] = ['gold', 'white', 'yellow', 'blue', 'red', 'violet'];
const LIVE_KIND: StarKind = 'botan';
const WARMUP_GAP_MS = 5000;
const WARMUP_IDLE_DEFAULT_SECONDS = 15;

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const audio = new ShowAudio();
const voice = new LiveVoice(audio, api);
const sim = new ShowSimulation();
const ambientSim = new ShowSimulation();
const ambient = new AmbientFireworks();

let state: LiveState = {
  paused: false,
  showNickname: true,
  soundEnabled: true,
  textDensity: 140,
  textFont: 'song',
  mainBrightness: 100,
  ambientBrightness: 100,
  ambientCount: 3,
  ambientInterval: 0.6,
  ambientStyles: [...AMBIENT_STYLE_IDS],
  ambientStyleCatalog: AMBIENT_STYLE_CATALOG,
  sfx: 'default',
  city: DEFAULT_BACKDROP.id,
  cities: BACKDROPS.map((item) => ({ id: item.id, name: item.name })),
  nowPlaying: null,
  queue: [],
  shows: [],
  warmup: { enabled: false, ambient: false, idleSeconds: WARMUP_IDLE_DEFAULT_SECONDS, effects: [] },
};

let renderer: ShowRenderer | null = null;
let rendererPromise: Promise<ShowRenderer | null> | null = null;
let livePlaying: LiveRequest | null = null;
let warmupPlaying = false;
let currentSpec: FireworkSpec | null = null;
let currentColor: ColorId = 'gold';
let sceneCity: BackdropSpec | null = null;
let sceneLoad: { city: BackdropSpec } | null = null;
let rafId = 0;
let lastFrame = 0;
let nextPending = false;
let playbackRevision = 0;
let nextTimer = 0;
let nextAllowedAt = 0;
let noticeTimer = 0;
let welcomeTimer = 0;
let connected = false;
let sourceHadError = false;
let audioUnlocked = false;
let eventSource: EventSource | null = null;
let warmupTimer = 0;
let warmupBag: WarmupEffect[] = [];
let warmupBagSource = '';
let lastWarmupKey = '';
let warmupColorStep = 0;
let lastActivityAt = Date.now();

function api(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (token) headers.set('x-live-token', token);
  return fetch(path, { ...init, headers });
}

async function postJSON(path: string, body: unknown): Promise<Response | null> {
  try {
    return await api(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(3000),
    });
  } catch (error) {
    console.error(error);
    return null;
  }
}

function playbackId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

type PlaybackReceipt = { id: string } | { id: string; kind: 'ambient' | 'warmup'; style: string };
const playbackDisplay = playbackId();
const playbackReceipts = new Map<string, PlaybackReceipt>();
let playbackSending = false;

function played(id?: string, automatic?: { kind: 'ambient' | 'warmup'; style: string }): void {
  if (preview || skyPreview || !id) return;
  // Keep interactive receipts if a long disconnect fills the in-memory buffer.
  if (playbackReceipts.size >= 600) {
    const oldestAutomatic = Array.from(playbackReceipts.values()).find(row => 'kind' in row);
    if (oldestAutomatic) playbackReceipts.delete(oldestAutomatic.id);
    else if (automatic) return;
    else playbackReceipts.delete(playbackReceipts.keys().next().value!);
  }
  playbackReceipts.set(id, { id, ...automatic });
}

async function sendPlayback(): Promise<void> {
  if (playbackSending || !playbackReceipts.size) return;
  playbackSending = true;
  const receipts = Array.from(playbackReceipts.values()).slice(0, 200);
  try {
    const response = await postJSON('/api/live/playback', { display: playbackDisplay, receipts });
    if (response?.ok) for (const receipt of receipts) playbackReceipts.delete(receipt.id);
  } finally {
    playbackSending = false;
  }
}

function showPreviewNotice(message: string, sticky = false): void {
  if (!preview && !skyPreview) return;
  liveNotice.hidden = false;
  liveNotice.textContent = message;
  window.clearTimeout(noticeTimer);
  if (!sticky) {
    noticeTimer = window.setTimeout(hideNotice, 3200);
  }
}

function hideNotice(): void {
  window.clearTimeout(noticeTimer);
  liveNotice.hidden = true;
}

function updateSoundHint(): void {
  liveAudioHint.hidden = !preview || state.paused || !state.soundEnabled || audioUnlocked;
}

async function unlockAudio(): Promise<void> {
  await audio.unlock();
  audioUnlocked = audio.running;
  updateSoundHint();
  syncVoice();
}

function syncVoice(): void {
  const enabled = state.soundEnabled && !state.paused;
  audio.setEffectsVolume((state.voice?.effectsVolume ?? 100) / 100);
  voice.sync(state.voice, voiceOutput && enabled && audio.running);
}

// The captured stage can be narrower than the browser displaying it.
function stageAspect(): number {
  return app.clientWidth / Math.max(1, app.clientHeight);
}

function syncRenderLoop(): void {
  if (sim.hasEffects || ambientSim.hasEffects) {
    startLoop();
  } else {
    stopLoop();
    if (state.paused) delete app.dataset.rendered;
    else syncIdleSky();
  }
}

function colorFor(index: number): ColorId {
  const safe = Number.isFinite(index) && index > 0 ? Math.floor(index) : 1;
  return LIVE_COLORS[(safe - 1) % LIVE_COLORS.length];
}

function warmupKey(effect: WarmupEffect): string {
  return `${effect.text}|${effect.color}`;
}

// Random order, every effect once per round, and never the same effect twice in a row.
function nextWarmupEffect(effects: WarmupEffect[]): WarmupEffect {
  const source = effects.map(warmupKey).join('\n');
  if (source !== warmupBagSource) {
    warmupBag = [];
    warmupBagSource = source;
  }
  if (!warmupBag.length) {
    warmupBag = [...effects];
    for (let i = warmupBag.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [warmupBag[i], warmupBag[j]] = [warmupBag[j], warmupBag[i]];
    }
    if (warmupBag.length > 1 && warmupKey(warmupBag[0]) === lastWarmupKey) {
      const swap = 1 + Math.floor(Math.random() * (warmupBag.length - 1));
      [warmupBag[0], warmupBag[swap]] = [warmupBag[swap], warmupBag[0]];
    }
  }
  const effect = warmupBag.shift() as WarmupEffect;
  lastWarmupKey = warmupKey(effect);
  return effect;
}

function hasQueuedPlayback(): boolean {
  return state.queue.length > 0 || state.shows.length > 0 || Boolean(state.nowPlaying || state.autoFireworksReady);
}

function hasRealWork(): boolean {
  return state.paused || hasQueuedPlayback();
}

function idleForWarmup(): boolean {
  return !livePlaying && !nextPending && !hasRealWork();
}

function selectedCity(): BackdropSpec {
  return BACKDROPS.find((item) => item.id === state.city) ?? DEFAULT_BACKDROP;
}

const pendingStyles: { style: string; effectId?: string }[] = [];
let lastShell = -Infinity;
let ambientUntil = 0;
const liveGuide = byId<HTMLElement>('liveGuide');
const liveGuideList = byId<HTMLUListElement>('liveGuideList');
let renderedGuide = '';

function updateGuide(): void {
  const entries = state.guide ?? [];
  liveGuide.hidden = preview || !entries.length;
  if (liveGuide.hidden) return;
  const contents = JSON.stringify(entries);
  if (contents === renderedGuide) return;
  renderedGuide = contents;
  const columns = Math.ceil(entries.length / 11);
  liveGuide.style.setProperty('--guide-columns', String(columns));
  liveGuide.toggleAttribute('data-dense', columns > 1);
  liveGuideList.replaceChildren(...entries.map(({ trigger, effect }) => {
    const row = document.createElement('li');
    const arrow = document.createElement('span');
    arrow.className = 'live-guide-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '→';
    row.append(trigger + ' ', arrow, ' ' + effect);
    return row;
  }));
}

function receivePulse(styles: string[], effectIds: (string | undefined)[] = [], priority = false): void {
  if (!styles.length || preview || festivalScene || state.paused || reserving(9)) return;
  // Bound both backlog and launch rate. Totals are maintained before sampling on the server.
  const incoming = styles.map((style, index) => ({ style, effectId: effectIds[index] }));
  if (priority) {
    pendingStyles.unshift(...incoming);
    pendingStyles.length = Math.min(pendingStyles.length, LIKE_SHELL_LIMIT);
  } else {
    pendingStyles.push(...incoming.slice(0, LIKE_SHELL_LIMIT - pendingStyles.length));
  }
  ambientUntil = performance.now() + 7500;
  syncAmbient();
}

function hideWelcome(): void {
  window.clearTimeout(welcomeTimer);
  liveWelcome.hidden = true;
  liveWelcome.textContent = '';
}

function receiveWelcome({ user, style, durationMs, effectId, styleId }: WelcomeEvent): void {
  if (preview || state.paused || festivalScene || reserving(0)) return;
  const message = state.showNickname && user ? `欢迎 ${user} 进入直播间` : '欢迎来到直播间';
  liveWelcome.hidden = false;
  liveWelcome.textContent = message;
  window.clearTimeout(welcomeTimer);
  welcomeTimer = window.setTimeout(hideWelcome, durationMs);
  played(effectId);
  if (style) receivePulse([style], [styleId], true);
}

function syncAmbient(): void {
  if (festivalScene || state.paused) return;
  if (livePlaying?.gift?.style === 'gala') {
    sceneLoad = null;
    if (ambientSim.ambient) ambientSim.end();
    delete app.dataset.ambient;
    return;
  }
  if (state.warmup?.ambient !== true && !pendingStyles.length && performance.now() >= ambientUntil) {
    pendingStyles.length = 0;
    if (ambientSim.ambient) {
      ambientSim.end();
      delete app.dataset.ambient;
      syncRenderLoop();
    } else {
      syncIdleSky();
    }
    return;
  }

  // An in-flight show owns the backdrop until it finishes.
  const city = livePlaying ? sceneCity : selectedCity();
  if (!city) return;
  if (sceneCity === city) {
    sceneLoad = null;
    if (!ambientSim.ambient || ambientSim.launchY !== city.launchY) {
      ambientSim.startAmbient(reducedMotion, city.launchY, ambientSim.launchY === city.launchY);
      ambient.reset();
      app.dataset.ambient = '1';
      app.dataset.rendered = '1';
      startLoop();
    }
    return;
  }

  loadSceneBackdrop(city);
}

function syncIdleSky(): void {
  if (skyPreview || simulator || state.paused || festivalScene || livePlaying || sim.hasEffects || ambientSim.hasEffects) return;
  const city = selectedCity();
  if (sceneCity !== city) {
    loadSceneBackdrop(city);
    return;
  }
  sceneLoad = null;
  renderer?.render(sim);
  app.dataset.rendered = '1';
}

function loadSceneBackdrop(city: BackdropSpec): void {
  if (sceneLoad?.city === city) return;
  const load = sceneLoad = { city };
  const isCurrent = () => sceneLoad === load && !festivalScene && !state.paused;
  void ensureRenderer().then(async instance => {
    if (!instance || !isCurrent() || !(await instance.setBackdrop(city, isCurrent)) || !isCurrent()) return;
    sim.end();
    sceneCity = city;
    syncAmbient();
  }).catch(console.error).finally(() => {
    if (sceneLoad === load) sceneLoad = null;
  });
}

function warmupAllowed(): boolean {
  return !festivalScene && !reserving(12) && Boolean(state.warmup?.enabled)
    && state.warmup.effects.length > 0
    && idleForWarmup();
}

function cancelWarmup(): void {
  window.clearTimeout(warmupTimer);
  warmupTimer = 0;
}

function scheduleWarmup(delay: number): void {
  cancelWarmup();
  if (!warmupAllowed()) return;
  warmupTimer = window.setTimeout(() => {
    warmupTimer = 0;
    void startWarmup();
  }, delay);
}

// Start once the queue has been quiet for the configured idle time.
function syncWarmup(): void {
  if (!warmupAllowed()) {
    cancelWarmup();
    return;
  }
  if (warmupTimer) return;
  const idleMs = (state.warmup.idleSeconds || WARMUP_IDLE_DEFAULT_SECONDS) * 1000;
  scheduleWarmup(Math.max(0, idleMs - (Date.now() - lastActivityAt)));
}

async function startWarmup(): Promise<void> {
  if (!warmupAllowed()) return;
  const effect = nextWarmupEffect(state.warmup.effects);
  await startShow(
    { id: playbackId(), user: '', text: effect.text, createdAt: Date.now(), index: 0 },
    effect,
  );
}

let featured = 0;
let featuredPage = 0;
let reportedMembers = 0;
let reportedCountdown = '';
let idleCopySource = liveIdleText.textContent ?? '';
let idleCopySummary = idleCopySource.replace(/\s*\n\s*/g, ' ');

function updateChrome(): void {
  // Keep the projection used to compile the current round until it ends.
  if (!livePlaying) app.dataset.framing = state.framing ?? 'phone';
  app.toggleAttribute('data-special', Boolean(livePlaying?.show));
  app.toggleAttribute('data-gift', !!livePlaying?.gift);
  liveNext.textContent = state.paused ? '烟花稍后继续' : '';
  if (state.idleCopy) {
    const { text, align } = state.idleCopy;
    liveIdleText.style.textAlign = align;
    if (text !== idleCopySource) {
      idleCopySummary = renderIdleCopy(liveIdleText, text);
      idleCopySource = text;
    }
  }

  if (livePlaying) {
    if (livePlaying.show) {
      const showId = livePlaying.show;
      const show = STAGED_SHOWS.find((item) => item.id === showId);
      currentColor = show?.halo[0] ?? 'gold';
      const user = livePlaying.user;
      liveNowUser.textContent = state.showNickname && user && user !== '操作台' ? user : '烟花表演';
      liveNowText.textContent = (livePlaying.mode === 'single' ? show?.shapeName : show?.name) ?? '';
    } else if (warmupPlaying) {
      liveNowUser.textContent = idleCopySummary;
      liveNowText.textContent = livePlaying.text;
    } else {
      const group = livePlaying.members ?? [livePlaying];
      const item = group[featured] ?? group[0];
      currentColor = colorFor(livePlaying.index + featured);
      liveNowUser.textContent = state.showNickname ? '@' + item.user : '直播间观众';
      liveNowText.textContent = item.screens?.[featuredPage]?.join('').trim() ?? item.text;
    }
    if (livePlaying.gift) {
      const { name, count } = livePlaying.gift;
      liveNowUser.textContent = state.showNickname ? '感谢 @' + livePlaying.user : '感谢直播间观众';
      liveNowText.textContent = '送出 ' + name + (count > 1 ? ' × ' + count : '');
      if (livePlaying.show && livePlaying.text !== '谢谢你') liveNowText.textContent += ' · ' + livePlaying.text;
    }
    liveNow.style.setProperty('--now-accent', COLOR_BY_ID[currentColor].hex);
  }

  updateSoundHint();
}

let festivalScene: CountdownScene | null = null;
let festivalFrame = 0;
let preloadedCity: BackdropSpec | null = null;
let festivalTimer = 0;
let clock = Date.now() - performance.now();
let calibrated = false;
const serverTime = () => clock + performance.now();

async function calibrate(): Promise<void> {
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    try {
      const response = await api('/api/live/health', { signal: AbortSignal.timeout(1800) });
      const { now } = await response.json();
      const elapsed = performance.now() - start;
      if (elapsed < best && Number.isFinite(now)) {
        clock = now - start - elapsed / 2;
        best = elapsed;
        calibrated = true;
      }
    } catch { break; } // Keep the last working clock during a disconnect.
  }
}

function reserving(seconds: number): boolean {
  const event = state.festival;
  const now = serverTime();
  return Boolean(event && now >= event.start - seconds * 1000 && now < event.end);
}

function festivalTick(): void {
  festivalFrame = 0;
  const event = state.festival;
  if (!festivalScene || !event || !reserving(0) || state.paused) {
    syncFestival();
    return;
  }
  if (renderer && app.dataset.rendered) {
    festivalScene.advance(event, serverTime(), stageAspect());
    renderer.render(sim, ambientSim);
    if (reportedCountdown !== event.id) {
      reportedCountdown = event.id;
      played(event.id);
    }
  }
  festivalFrame = requestAnimationFrame(festivalTick);
}

function syncFestival(): void {
  window.clearTimeout(festivalTimer);
  const event = state.festival;
  if (!state.paused && event && reserving(0)) {
    if (festivalScene) return;
    stopPlayback();
    const scene = festivalScene = new CountdownScene(sim, ambientSim, selectedCity().launchY,
      reducedMotion, resolveTextFont(state.textFont), state.textDensity / 100,
      (level, note) => audio.festivalBeat(level, note),
      index => played(`${event.id}:${index}`));
    app.dataset.festival = '1';
    const city = selectedCity();
    void ensureRenderer().then(async instance => {
      if (festivalScene !== scene) return;
      if (!instance) throw new Error('WebGL unavailable');
      await instance.setBackdrop(city, () => festivalScene === scene);
      if (festivalScene !== scene) return;
      sceneCity = city;
      app.dataset.rendered = '1';
    }).catch(error => {
      if (festivalScene !== scene) return;
      console.error(error);
      delete app.dataset.festival;
      showPreviewNotice('倒计时画面加载失败，请刷新重试', true);
    });
    festivalTick();
    return;
  }
  if (festivalScene) {
    cancelAnimationFrame(festivalFrame);
    sim.end();
    ambientSim.end();
    festivalScene = null;
    delete app.dataset.festival;
    delete app.dataset.rendered;
    audio.stopShow(.15);
    lastActivityAt = Date.now();
    updateChrome();
    syncAmbient();
    syncWarmup();
    hideNotice();
    if (rehearsal) showPreviewNotice('彩排结束 · 刷新可重播', true);
    else if (!state.paused) scheduleNext(0);
  }
  if (event && !state.paused && serverTime() < event.start) {
    const wait = event.start - serverTime();
    const preloadIn = event.zero - serverTime() - 60000;
    if (preloadIn <= 0) {
      audio.prepareSounds();
      const city = selectedCity();
      if (city !== preloadedCity) {
        preloadedCity = city;
        void ensureRenderer().then(instance => instance?.preloadBackdrop(city)).catch(console.error);
      }
    }
    festivalTimer = window.setTimeout(syncFestival, Math.min(30000, Math.max(1, preloadIn > 0 ? preloadIn : wait)));
  }
}

function applyState(next: LiveState): void {
  if (next.festival && next.festival.id !== state.festival?.id && !preview) {
    calibrated = false;
    void calibrate().then(syncFestival);
  }
  if (!calibrated && next.serverNow) clock = next.serverNow - performance.now();
  if (next.pulseGeneration !== undefined && next.pulseGeneration !== state.pulseGeneration) {
    pendingStyles.length = 0;
    hideWelcome();
  }
  const wasPaused = state.paused;
  state = {
    ...state,
    ...next,
    cities: next.cities?.length ? next.cities : state.cities,
  };
  updateGuide();
  renderer?.setSkyLighting(state);
  sim.mainBrightnessScale = state.mainBrightness / 100;
  ambientSim.ambientBrightnessScale = state.ambientBrightness / 100;
  ambient.count = state.ambientCount ?? 3;
  ambient.interval = state.ambientInterval ?? 0.6;
  ambient.styles = Array.isArray(state.ambientStyles) && state.ambientStyles.length
    ? state.ambientStyles
    : [...AMBIENT_STYLE_IDS];
  app.toggleAttribute('data-paused', state.paused);
  if (!state.welcome?.enabled) hideWelcome();
  else if (!state.showNickname && !liveWelcome.hidden) liveWelcome.textContent = '欢迎来到直播间';
  audio.setEnabled(state.soundEnabled && !state.paused, state.paused ? 0 : undefined);
  audio.setSfx(state.sfx);
  syncVoice();
  const playing = state.nowPlaying;
  const superseded = livePlaying && !warmupPlaying && playing?.id === livePlaying.id &&
    (playing.restartPending || playing.startedAt !== livePlaying.startedAt);
  if ((state.paused && !wasPaused) || superseded) stopPlayback();
  if (!state.paused && state.soundEnabled && !audioUnlocked) {
    void unlockAudio();
  }
  syncFestival();
  updateChrome();
  if (hasRealWork() || wasPaused) lastActivityAt = Date.now();
  if (!nextPending && !livePlaying && !state.paused && hasQueuedPlayback()) {
    scheduleNext(120);
  }
  syncWarmup();
  syncAmbient();
}

function ensureRenderer(): Promise<ShowRenderer | null> {
  if (renderer) return Promise.resolve(renderer);
  if (!rendererPromise) {
    rendererPromise = ShowRenderer.create(fx)
      .then((instance) => {
        renderer = instance;
        instance.setBackdropGain(0.95);
        instance.setSkyLighting(state);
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

function startLoop(): void {
  if (!rafId) rafId = requestAnimationFrame(tick);
}

function stopLoop(): void {
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
  lastFrame = 0;
}

function stopPlayback(): void {
  playbackRevision++;
  window.clearTimeout(nextTimer);
  cancelWarmup();
  sceneLoad = null;
  livePlaying = null;
  warmupPlaying = false;
  currentSpec = null;
  sim.end();
  pendingStyles.length = ambientUntil = 0;
  ambientSim.end();
  app.dataset.playing = '0';
  delete app.dataset.ambient;
  syncRenderLoop();
  audio.stopShow(0);
  hideNotice();
  hideWelcome();
}

function syncFeatured(spec: FireworkSpec): void {
  const previous = featured;
  const previousPage = featuredPage;
  while (spec.centers?.[featured + 1] && sim.time >= spec.burstTime + spec.centers[featured + 1].delay) featured++;
  const pages = livePlaying?.timing?.pageOffsets?.[featured];
  const sinceBurst = sim.time - spec.burstTime - (spec.centers?.[featured]?.delay ?? 0);
  featuredPage = Math.max(0, (pages?.filter(offset => offset <= sinceBurst).length ?? 0) - 1);
  if (previous !== featured || previousPage !== featuredPage) updateChrome();
}

function reportCurrentShow(): void {
  if (!livePlaying || !currentSpec) return;
  const members = livePlaying.members;
  if (!members) {
    if (reportedMembers) return;
    reportedMembers = 1;
    played(livePlaying.id, warmupPlaying ? { kind: 'warmup', style: livePlaying.text } : undefined);
    return;
  }
  // A batch may be skipped before the later members' text appears.
  while (reportedMembers < members.length && sim.time >= currentSpec.burstTime + (currentSpec.centers?.[reportedMembers]?.delay ?? 0)) {
    played(members[reportedMembers++].id);
  }
}

function tick(now: number): void {
  rafId = 0;
  // A queued animation frame can predate the first render of a new show.
  if (now < lastFrame) {
    startLoop();
    return;
  }
  const delta = lastFrame ? (now - lastFrame) / 1000 : 1 / 60;
  if (!currentSpec && lastFrame && delta < 1 / 30 - 0.001) {
    startLoop();
    return;
  }
  lastFrame = now;
  sim.update(delta);
  if (ambientSim.hasEffects) ambientSim.update(delta);
  if (ambientSim.ambient) {
    const aspect = stageAspect();
    // Pace long bursts without spawning hundreds of particle systems in one frame.
    if (pendingStyles.length && reserving(9)) pendingStyles.length = 0;
    const dense = pendingStyles.length > 10;
    const interval = reducedMotion ? 400 : currentSpec ? (dense ? 180 : 250) : (dense ? 85 : 140);
    if (pendingStyles.length && now - lastShell >= interval) {
      const { style, effectId } = pendingStyles.shift()!;
      ambient.launch(ambientSim, aspect, 0, style);
      played(effectId);
      lastShell = now;
      ambientUntil = now + 7500;
    }
    if (state.warmup?.ambient && now - lastShell > 500) {
      ambient.update(ambientSim, aspect, style => played(playbackId(), { kind: 'ambient', style }));
    }
    if (!state.warmup?.ambient && now >= ambientUntil) syncAmbient();
  }
  if (currentSpec) syncFeatured(currentSpec);
  renderer?.render(sim, ambientSim.hasEffects ? ambientSim : undefined);
  reportCurrentShow();

  if (currentSpec && sim.time >= currentSpec.duration - LIVE_PLAYBACK_TAIL) {
    finishShow();
    return;
  }
  syncRenderLoop();
}

function failShow(request: LiveRequest, message: string): void {
  if (warmupPlaying) {
    console.warn(`[warmup] ${message}`);
    warmupPlaying = false;
    livePlaying = null;
    currentSpec = null;
    sim.end();
    app.dataset.playing = '0';
    syncRenderLoop();
    syncAmbient();
    audio.stopShow(0.2);
    updateChrome();
    scheduleWarmup(WARMUP_GAP_MS);
    return;
  }
  console.warn(message);
  showPreviewNotice(message);
  if (livePlaying?.id === request.id) livePlaying = null;
  if (state.nowPlaying?.id === request.id) state.nowPlaying = null;
  currentSpec = null;
  sim.end();
  app.dataset.playing = '0';
  syncRenderLoop();
  syncAmbient();
  audio.stopShow(0.2);
  updateChrome();
  if (preview) return;
  nextAllowedAt = Date.now() + 1000;
  void acknowledge(request);
}

async function startShow(request: LiveRequest, warmup: WarmupEffect | null = null): Promise<void> {
  if (state.paused || livePlaying) return;
  if (request.gift?.style === 'gala' && request.show === 'phoenix') {
    const elapsed = request.elapsed ?? 0;
    const phoenixSeconds = STAGED_SHOWS.find(show => show.id === 'phoenix')?.liveSeconds ?? SHOW_DURATION - LIVE_PLAYBACK_TAIL;
    if (elapsed >= phoenixSeconds) {
      request.show = 'heart-deluxe';
      request.elapsed = elapsed - phoenixSeconds;
    }
  }
  livePlaying = request;
  sceneLoad = null;
  warmupPlaying = Boolean(warmup);
  if (!warmup) state.nowPlaying = request;

  featured = 0;
  featuredPage = 0;
  reportedMembers = 0;
  const group = request.members ?? [request];
  const density = (request.textDensity ?? state.textDensity) / 100;
  const font = resolveTextFont(request.textFont ?? state.textFont);
  if (warmup) currentColor = warmup.color || colorFor(++warmupColorStep);
  let spec: FireworkSpec;
  try {
    if (request.show) {
      const show = STAGED_SHOWS.find((item) => item.id === request.show);
      if (!show) throw new Error(`unknown show: ${request.show}`);
      spec = buildShow(show, undefined, { single: request.mode === 'single', aspect: stageAspect() });
    } else {
      const parts = group.map((item, i) => {
        const color = warmup ? currentColor : colorFor(request.index + i);
        const buildPage = (text: string, layout: 'lines' | 'row') => {
          const dotLimit = liveTextBudget(text.replaceAll('\n', ''), density);
          const strokes = buildTextPreset(text, font, layout, color, LIVE_KIND, dotLimit, true);
          const visible = strokes.length ? strokes : buildTextPreset('烟花', font, 'row', color, LIVE_KIND, dotLimit, true);
          return compileFirework(visible, undefined, 'live');
        };
        if (!item.screens || item.screens.length === 1 && item.screens[0].length === 1) {
          return buildPage(item.text, 'row');
        }
        return item.screens.map(lines => buildPage(lines.map(line => line.trim()).join('\n'), 'lines'));
      });
      spec = combineLiveShows(parts, stageAspect(), request.timing);
    }
  } catch (error) {
    console.error(error);
    failShow(request, '这条文字暂时放不出来');
    return;
  }

  updateChrome();
  const instance = await ensureRenderer();
  if (livePlaying !== request) return;
  if (!instance) {
    failShow(request, '这台设备暂时无法启动夜空');
    return;
  }

  const citySpec = selectedCity();
  const ready = await instance.setBackdrop(citySpec, () => livePlaying === request).catch((error: unknown) => {
    console.error(error);
    return false;
  });
  if (livePlaying !== request) return;
  if (!ready) {
    failShow(request, '夜景加载失败');
    return;
  }
  // Decode and mix the first set before starting the visual clock.
  const syncStart = state.soundEnabled && (state.sfx !== 'default' || !!request.show);
  if (syncStart) audio.prepareSounds();
  app.dataset.rendered = '1';
  lastFrame = 0;
  currentSpec = spec;
  hideNotice();
  instance.resize();
  const cameraZ = !sim.hasEffects && ambientSim.hasEffects ? ambientSim.cameraZ : undefined;
  sim.start(spec, reducedMotion, citySpec.launchY, sceneCity === citySpec && sim.smoke.length > 0, cameraZ);
  const resumeAtElapsed = spec.blessing || request.gift || request.automatic;
  if (resumeAtElapsed && request.elapsed) {
    sim.update(request.elapsed);
    syncFeatured(spec);
    if (request.members && spec.centers) {
      reportedMembers = spec.centers.filter(center => sim.time > spec.burstTime + center.delay).length;
    }
    if (sim.time >= spec.duration - LIVE_PLAYBACK_TAIL) {
      finishShow();
      return;
    }
  }
  sceneCity = citySpec;
  if (request.gift?.style === 'double') ambientUntil = performance.now() + 7500;
  syncAmbient();
  if (request.gift?.style === 'double' && ambientSim.ambient && !reducedMotion && sim.time < 1) {
    for (let i = 0; i < 6; i++) ambient.launch(ambientSim, stageAspect(), 0.3 + i * 0.39);
  }
  instance.render(sim, ambientSim.hasEffects ? ambientSim : undefined);
  reportCurrentShow();
  app.dataset.playing = '1';
  if (syncStart) lastFrame = performance.now();
  startLoop();
  updateChrome();

  void audio.unlock().then(() => {
    audioUnlocked = audio.running;
    updateSoundHint();
    syncVoice();
    if (livePlaying === request && !state.paused && state.soundEnabled) {
      audio.playShow(
        spec.burstTime,
        spec.satellites.map((satellite) => satellite.delay),
        spec.coastTime,
        spec.centers?.slice(1),
        false,
        resumeAtElapsed ? sim.time : request.show ? 0 : undefined,
        !!request.gift && !(request.gift.style === 'gala' && request.show === 'heart-deluxe'),
      );
    }
  });
}

function finishShow(): void {
  if (!livePlaying) return;
  if (livePlaying.gift?.style === 'gala' && livePlaying.show === 'phoenix') {
    const next = { ...livePlaying, show: 'heart-deluxe', elapsed: 0 };
    livePlaying = null;
    currentSpec = null;
    sim.end(true);
    audio.stopShow(0.2);
    void startShow(next).catch(() => {
      if (livePlaying === next) failShow(next, '礼物演出加载失败');
    });
    return;
  }
  if (warmupPlaying) {
    warmupPlaying = false;
    livePlaying = null;
    currentSpec = null;
    sim.end(true);
    syncRenderLoop();
    app.dataset.playing = '0';
    audio.stopShow(0.7);
    nextAllowedAt = Date.now() + 600;
    updateChrome();
    if (hasRealWork()) scheduleNext(600);
    else scheduleWarmup(WARMUP_GAP_MS);
    syncAmbient();
    return;
  }
  const request = livePlaying;
  livePlaying = null;
  currentSpec = null;
  sim.end(true);
  syncRenderLoop();
  app.dataset.playing = '0';
  audio.stopShow(0.7);
  state.nowPlaying = null;
  if (request.gift) syncAmbient();
  if (preview) {
    updateChrome();
    liveNext.textContent = '预览结束 · 刷新重播';
    return;
  }
  const gap = (state.settings?.gap ?? 1.3) * 1000;
  nextAllowedAt = Date.now() + gap;
  lastActivityAt = Date.now();
  updateChrome();
  void acknowledge(request);
}

// A dropped response may mean the server already finished this exact playback.
// The id and start time protect the next round and any replay after a pause.
async function acknowledge(request: LiveRequest): Promise<void> {
  nextPending = true;
  try {
    const receipt = { id: request.id, startedAt: request.startedAt };
    const first = await postJSON('/api/live/done', receipt);
    if (!first?.ok) {
      const retry = await postJSON('/api/live/done', receipt);
      if (!retry?.ok) await refreshState();
    }
  } finally {
    nextPending = false;
    scheduleNext(0);
    syncWarmup();
    syncAmbient();
  }
}

function abortShow(): void {
  if (!livePlaying) return;
  livePlaying = null;
  currentSpec = null;
  sim.end();
  state.nowPlaying = null;
  app.dataset.playing = '0';
  syncRenderLoop();
  audio.stopShow(0.3);
  nextAllowedAt = Date.now() + 900;
  updateChrome();
  scheduleNext(900);
  syncAmbient();
}

function scheduleNext(delay: number): void {
  window.clearTimeout(nextTimer);
  if (state.paused) return;
  const wait = Math.max(0, delay, nextAllowedAt - Date.now());
  nextTimer = window.setTimeout(() => {
    void maybeStartNext();
  }, wait);
}

async function maybeStartNext(): Promise<void> {
  if (preview || festivalScene || reserving(0) || livePlaying || nextPending || state.paused) return;
  if (!hasQueuedPlayback()) return;
  if (Date.now() < nextAllowedAt) {
    scheduleNext(nextAllowedAt - Date.now());
    return;
  }

  nextPending = true;
  const revision = playbackRevision;
  try {
    const response = await api('/api/live/next', { method: 'POST', signal: AbortSignal.timeout(5000) });
    if (response.status === 204) {
      if (!state.paused && hasQueuedPlayback()) {
        scheduleNext(1500);
      }
      return;
    }
    if (!response.ok) throw new Error(`next failed: ${response.status}`);
    const request = (await response.json()) as LiveRequest;
    if (!request?.id || revision !== playbackRevision || state.paused) return;
    // startShow claims livePlaying before loading assets, so the next request needn't wait for them.
    void startShow(request).catch((error: unknown) => {
      console.error(error);
      if (livePlaying === request) failShow(request, '这轮烟花暂时放不出来');
    });
  } catch (error) {
    if (revision !== playbackRevision || state.paused) return;
    console.error(error);
    scheduleNext(3000);
  } finally {
    nextPending = false;
    if (revision !== playbackRevision && !state.paused && hasQueuedPlayback()) scheduleNext(0);
    syncAmbient();
  }
}

async function refreshState(): Promise<void> {
  try {
    const response = await api('/api/live/state', { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`state failed: ${response.status}`);
    const data = (await response.json()) as StateEvent;
    applyState(data);
  } catch (error) {
    console.error(error);
  }
}

async function reloadIfStale(): Promise<void> {
  try {
    const response = await api('/live.html');
    if (!response.ok) return;
    const html = await response.text();
    const current = document.querySelector('script[type="module"][src]')?.getAttribute('src');
    const next = /<script[^>]*type="module"[^>]*src="([^"]+)"/.exec(html)?.[1];
    if (current && next && current !== next) window.location.reload();
  } catch (error) {
    console.error(error);
  }
}

function connectEvents(): void {
  eventSource?.close();
  const suffix = token ? `?token=${encodeURIComponent(token)}` : '';
  const source = new EventSource(`/api/live/events${suffix}`);
  eventSource = source;

  source.onopen = () => {
    const reconnected = sourceHadError;
    sourceHadError = false;
    connected = true;
    hideNotice();
    if (reconnected) void reloadIfStale();
  };

  source.onerror = () => {
    sourceHadError = true;
    connected = false;
  };

  source.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data) as LiveEvent;
      if (data.type === 'pulse') {
        receivePulse(data.styles, data.effectIds);
      } else if (data.type === 'welcome') {
        receiveWelcome(data);
      } else if (data.type === 'state') {
        applyState(data);
      } else if (data.type === 'play') {
        nextAllowedAt = 0;
      } else if (data.type === 'skip' && livePlaying?.id === data.id) {
        abortShow();
      } else if (data.type === 'show') {
        // A staged show was requested to play now: drop any warm-up text and claim it at once.
        if (warmupPlaying) abortShow();
        nextAllowedAt = 0;
        window.clearTimeout(nextTimer);
        scheduleNext(0);
      }
    } catch (error) {
      console.error(error);
    }
  };
}

function setupSkyPreview(): void {
  app.dataset.skyPreview = '1';
  const sample = STAGED_SHOWS.find(show => show.id === 'sphere-bloom');
  const validBrightness = (value: unknown, max: number) =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;
  const validTint = (value: unknown) =>
    typeof value === 'string' && (value === 'auto' || /^#[0-9a-f]{6}$/i.test(value));
  let sampleKey = '';
  let request = 0;
  window.addEventListener('message', async ({ source, origin, data }) => {
    if (window.parent === window || source !== window.parent || origin !== location.origin ||
      data?.type !== 'sky-preview') return;
    const lighting = data.lighting;
    if (!validBrightness(lighting?.skyBrightness, 225) || !validBrightness(lighting?.skyGlowBrightness, 300) ||
      !validTint(lighting?.skyTint) || !validTint(lighting?.skyGlowTint)) return;
    const revision = ++request;
    const isCurrent = () => request === revision;
    const city = BACKDROPS.find((item) => item.id === data.city) ?? DEFAULT_BACKDROP;
    try {
      const instance = await ensureRenderer();
      if (!isCurrent()) return;
      if (!instance || !(await instance.setBackdrop(city, isCurrent))) {
        if (isCurrent()) showPreviewNotice('夜空预览暂不可用', true);
        return;
      }
      if (!isCurrent()) return;
      instance.setSkyLighting(lighting);
      app.dataset.framing = data.framing === 'window' ? 'window' : 'phone';
      const key = data.lit === true && sample ? `${city.id}:${app.dataset.framing}` : '';
      if (key !== sampleKey) {
        if (key && sample) {
          const spec = buildShow(sample, 139, { single: true, aspect: stageAspect() });
          sim.start(spec, false, city.launchY);
          sim.update(spec.burstTime + 0.22);
          sim.shakeX = sim.shakeY = 0;
        } else {
          sim.end();
        }
        sampleKey = key;
      }
      instance.render(sim);
      app.dataset.rendered = '1';
      hideNotice();
    } catch (error) {
      console.error(error);
      if (isCurrent()) showPreviewNotice('夜空预览暂不可用', true);
    }
  });
}

function applyPreviewState(snapshot: LiveState, festival?: Festival): void {
  const { city, framing, sfx, soundEnabled, textDensity, textFont, skyBrightness, skyTint,
    skyGlowBrightness, skyGlowTint, mainBrightness, ambientBrightness } = snapshot;
  applyState({ ...state, city, framing, sfx, soundEnabled, voice: snapshot.voice, textDensity, textFont, skyBrightness, skyTint,
    skyGlowBrightness, skyGlowTint, mainBrightness, ambientBrightness, festival,
    showNickname: festival ? snapshot.showNickname : state.showNickname });
}

async function bootstrap(): Promise<void> {
  if (skyPreview) {
    setupSkyPreview();
    return;
  }
  // Never let a stale operator iframe claim a live show.
  if (simulator) return;
  if (rehearsal) {
    try {
      const options = JSON.parse(decodeURIComponent(location.hash.slice(1)));
      const [snapshot, sample] = await Promise.all([
        api('/api/live/state'), postJSON('/api/live/countdown', { ...options, preview: true }), ensureRenderer(),
      ]);
      if (!snapshot.ok || !sample?.ok) throw new Error();
      const display: LiveState = await snapshot.json();
      const { festival } = await sample.json();
      if (!display.showNickname) for (const person of festival.people) person.user = '';
      clock = (options.short ? festival.zero - 5000 : festival.start) - performance.now();
      applyPreviewState(display, festival);
    } catch { showPreviewNotice('彩排加载失败，请检查配置', true); }
    return;
  }
  if (preview) {
    try {
      const [snapshot, sample] = await Promise.all([api('/api/live/state'), api('/api/live/preview')]);
      if (!snapshot.ok || !sample.ok) throw new Error();
      applyPreviewState(await snapshot.json());
      const request = await sample.json();
      if (location.hash) {
        const selected = JSON.parse(decodeURIComponent(location.hash.slice(1)));
        if (selected.action === 'ambient' && AMBIENT_STYLE_IDS.includes(selected.id)) {
          pendingStyles.push({ style: selected.id });
          ambientUntil = performance.now() + 7500;
          syncAmbient();
          return;
        }
        if (selected.action !== 'show' || !STAGED_SHOWS.some(show => show.id === selected.id)) throw new Error();
        request.show = selected.id;
        request.mode = selected.mode;
      }
      await startShow(request);
    } catch {
      showPreviewNotice('预览加载失败，请刷新重试', true);
    }
    return;
  }
  updateChrome();
  await refreshState();
  const syncClock = () => { if (state.festival) void calibrate().then(syncFestival); };
  window.setInterval(syncClock, 15000);
  const report = () => void postJSON('/api/live/screen', {
    ready: !!renderer, audio: audio.running, width: innerWidth, height: innerHeight,
  });
  report();
  window.setInterval(report, 5000);
  window.setInterval(() => void sendPlayback(), 1000);
  window.addEventListener('pagehide', () => {
    if (!playbackReceipts.size) return;
    const receipts = Array.from(playbackReceipts.values()).slice(0, 200);
    void api('/api/live/playback', {
      method: 'POST', headers: { 'content-type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ display: playbackDisplay, receipts }),
    }).catch(() => {});
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncClock(); });
  connectEvents();

  window.setInterval(() => {
    if (!connected) void refreshState();
    if (!livePlaying && !state.paused && hasQueuedPlayback()) {
      void maybeStartNext();
    }
    syncWarmup();
  }, 3500);
}

liveAudioHint.addEventListener('click', () => {
  void unlockAudio();
});

document.addEventListener(
  'pointerdown',
  () => {
    if (!skyPreview) void unlockAudio();
  },
  { once: true },
);

window.addEventListener('resize', () => {
  renderer?.resize();
  if (festivalScene || (skyPreview && app.dataset.rendered)) renderer?.render(sim);
  else syncIdleSky();
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !currentSpec?.blessing) lastFrame = 0;
});

window.addEventListener('beforeunload', () => {
  eventSource?.close();
  stopLoop();
  voice.dispose();
  audio.dispose();
  renderer?.dispose();
});

if ((import.meta as { env?: { DEV?: boolean } }).env?.DEV) {
  (window as unknown as Record<string, unknown>).__hanabiLive = {
    getState: () => state,
    getPlaying: () => livePlaying,
    getSpec: () => currentSpec,
    next: maybeStartNext,
  };
}

void bootstrap();
