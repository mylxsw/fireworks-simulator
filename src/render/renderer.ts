import { BurstLights } from './lighting';
import {
  createProgram,
  createTextureFromImage,
  lookAt,
  multiply,
  perspective,
  projectPoint,
  RenderTarget,
} from './glutil';
import {
  compositeFrag,
  downFrag,
  fullscreenVert,
  smokeFrag,
  smokeVert,
  starFrag,
  starGlowFrag,
  starGlowVert,
  starVert,
  upFrag,
} from './shaders';
import { CAMERA_FOV, GRAVITY, MAX_LIVE_DOTS } from '../firework/types';
import { DEFAULT_BACKDROP, type BackdropSpec } from '../backdrops';
import { MAX_SMOKE, SPHERE_DRAG, type ShowSimulation } from '../firework/simulation';

// Three overlapping inscriptions plus crowns, shells and up to 1800 sparks.
const MAX_STARS = 3 * MAX_LIVE_DOTS + 3000;
const STAR_FLOATS = 16;
const SMOKE_FLOATS = 13;
const BLOOM_LEVELS = 5;

// The camera sits low over the water while fireworks burst well above it, so
// direct burst light and its mirror image both stay inside the portrait frame.
const EYE_ABOVE_WATER = 0.3;
const BASE_EXPOSURE = 1.28;

export interface SkyLighting {
  skyBrightness?: number;
  skyTint?: string;
  skyGlowBrightness?: number;
  skyGlowTint?: string;
}

type Tint = [number, number, number, number];
const ORIGINAL_TINT: Tint = [1, 1, 1, 0];

function skyTintFromHex(hex: string): Tint {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return ORIGINAL_TINT;
  const rgb = Number.parseInt(hex.slice(1), 16);
  const [red, green, blue] = [16, 8, 0].map(shift => (((rgb >> shift) & 255) / 255) ** 2.2);
  // The color picker supplies a hue and saturation. The slider controls the light level.
  const luminance = red * 0.2126 + green * 0.7152 + blue * 0.0722;
  return luminance ? [red / luminance, green / luminance, blue / luminance, 1] : [1, 1, 1, 1];
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

function makeFallbackPlate(): HTMLCanvasElement {
  const halfW = 768;
  const halfH = 384;
  const canvas = document.createElement('canvas');
  canvas.width = halfW;
  canvas.height = halfH * 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const top = ctx.createLinearGradient(0, 0, 0, halfH);
  top.addColorStop(0, 'rgba(78,92,116,0.95)');
  top.addColorStop(1, 'rgba(44,52,70,0.98)');
  ctx.fillStyle = top;
  ctx.fillRect(0, halfH * 0.62, halfW, halfH * 0.38);
  ctx.fillStyle = top;
  for (let x = 40; x < halfW; x += 74) {
    const h = 90 + ((x * 37) % 180);
    ctx.fillRect(x, halfH - h, 44, h);
    const bottom = ctx.createLinearGradient(0, 0, 0, halfH);
    bottom.addColorStop(0, 'rgba(40,48,64,1)');
    bottom.addColorStop(1, 'rgba(26,32,44,1)');
    ctx.fillStyle = bottom;
    ctx.fillRect(x, halfH + halfH - h, 44, h);
    for (let wy = halfH + halfH - h + 12; wy < halfH * 2 - 8; wy += 16) {
      for (let wx = x + 6; wx < x + 38; wx += 11) {
        if ((wx * 13 + wy * 7) % 5 === 0) {
          ctx.fillStyle = 'rgba(255,214,150,0.85)';
          ctx.fillRect(wx, wy, 4, 5);
        }
      }
    }
    ctx.fillStyle = top;
  }
  ctx.clearRect(0, 0, halfW, halfH * 0.5);
  return canvas;
}

function makeFallbackSmoke(variant: number): HTMLCanvasElement {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(180, 205, 235, 0.72)');
  gradient.addColorStop(0.4, 'rgba(145, 175, 210, 0.32)');
  gradient.addColorStop(0.72, 'rgba(110, 140, 180, 0.08)');
  gradient.addColorStop(1, 'rgba(80, 105, 145, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);

  let seed = 1000 + variant * 77;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 26; i += 1) {
    const x = size / 2 + (rand() - 0.5) * size * 0.68;
    const y = size / 2 + (rand() - 0.5) * size * 0.68;
    const r = 22 + rand() * 90;
    const hole = ctx.createRadialGradient(x, y, r * 0.1, x, y, r);
    hole.addColorStop(0, `rgba(0,0,0,${0.10 + rand() * 0.2})`);
    hole.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = hole;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  return canvas;
}

interface CameraState {
  eye: [number, number, number];
  right: [number, number, number];
  up: [number, number, number];
  forward: [number, number, number];
  waterY: number;
  horizon: number;
}

interface CityLayout {
  height: number;
  width: number;
  wide: number;
}

export class ShowRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly canvas: HTMLCanvasElement;

  private progStar: WebGLProgram;
  private progStarGlow: WebGLProgram;
  private progSmoke: WebGLProgram;
  private progDown: WebGLProgram;
  private progUp: WebGLProgram;
  private progComposite: WebGLProgram;

  private vaoFull: WebGLVertexArrayObject;
  private vaoStar: WebGLVertexArrayObject;
  private vaoSmoke: WebGLVertexArrayObject;
  private starBuffer: WebGLBuffer;
  private smokeBuffer: WebGLBuffer;

  private starData = new Float32Array(MAX_STARS * STAR_FLOATS);
  private smokeData = new Float32Array(MAX_SMOKE * SMOKE_FLOATS);

  private sceneRT: RenderTarget | null = null;
  private bloomRTs: RenderTarget[] = [];
  private hdr = false;

  private cityTexPortrait: WebGLTexture | null = null;
  private cityTexWide: WebGLTexture | null = null;
  private fallbackCityTex: WebGLTexture | null = null;
  private readonly cityTextures = new Map<string, WebGLTexture>();
  private backdrop: BackdropSpec = DEFAULT_BACKDROP;
  private backdropToken = 0;
  private readonly burstLights = new BurstLights();
  private exposureScale = 1.0;
  private skyBrightness = 1;
  private skyTint = ORIGINAL_TINT;
  private skyGlowBrightness = 1;
  private skyGlowTint = ORIGINAL_TINT;
  private smokeTex: WebGLTexture | null = null;

  private pixelWidth = 0;
  private pixelHeight = 0;

  readonly ready: boolean;

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext) {
    this.canvas = canvas;
    this.gl = gl;

    const colorFloat = Boolean(gl.getExtension('EXT_color_buffer_float'));
    this.hdr = colorFloat;

    this.progStar = createProgram(gl, starVert, starFrag);
    this.progStarGlow = createProgram(gl, starGlowVert, starGlowFrag);
    this.progSmoke = createProgram(gl, smokeVert, smokeFrag);
    this.progDown = createProgram(gl, fullscreenVert, downFrag);
    this.progUp = createProgram(gl, fullscreenVert, upFrag);
    this.progComposite = createProgram(gl, fullscreenVert, compositeFrag);

    const quad = gl.createBuffer();
    const starCorners = gl.createBuffer();
    const smokeCorners = gl.createBuffer();
    const indices = gl.createBuffer();
    const starBuffer = gl.createBuffer();
    const smokeBuffer = gl.createBuffer();
    const vaoFull = gl.createVertexArray();
    const vaoStar = gl.createVertexArray();
    const vaoSmoke = gl.createVertexArray();
    if (
      !quad ||
      !starCorners ||
      !smokeCorners ||
      !indices ||
      !starBuffer ||
      !smokeBuffer ||
      !vaoFull ||
      !vaoStar ||
      !vaoSmoke
    ) {
      throw new Error('Unable to allocate WebGL buffers');
    }
    this.starBuffer = starBuffer;
    this.smokeBuffer = smokeBuffer;
    this.vaoFull = vaoFull;
    this.vaoStar = vaoStar;
    this.vaoSmoke = vaoSmoke;

    const quadData = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, quadData, gl.STATIC_DRAW);
    gl.bindVertexArray(vaoFull);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    const corners = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
    const indexData = new Uint16Array([0, 1, 2, 2, 1, 3]);
    gl.bindBuffer(gl.ARRAY_BUFFER, starCorners);
    gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, smokeCorners);
    gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indexData, gl.STATIC_DRAW);

    // Star instancing: prev(3), pos(3), color(3), size(1), intensity(1), age(1), seed(1)
    gl.bindVertexArray(vaoStar);
    gl.bindBuffer(gl.ARRAY_BUFFER, starCorners);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
    gl.bindBuffer(gl.ARRAY_BUFFER, starBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, MAX_STARS * STAR_FLOATS * 4, gl.DYNAMIC_DRAW);
    const strideStar = STAR_FLOATS * 4;
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, strideStar, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, strideStar, 12);
    gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 3, gl.FLOAT, false, strideStar, 24);
    gl.vertexAttribDivisor(3, 1);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 1, gl.FLOAT, false, strideStar, 36);
    gl.vertexAttribDivisor(4, 1);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 1, gl.FLOAT, false, strideStar, 40);
    gl.vertexAttribDivisor(5, 1);
    gl.enableVertexAttribArray(6);
    gl.vertexAttribPointer(6, 1, gl.FLOAT, false, strideStar, 44);
    gl.vertexAttribDivisor(6, 1);
    gl.enableVertexAttribArray(7);
    gl.vertexAttribPointer(7, 1, gl.FLOAT, false, strideStar, 48);
    gl.vertexAttribDivisor(7, 1);
    gl.enableVertexAttribArray(8);
    gl.vertexAttribPointer(8, 1, gl.FLOAT, false, strideStar, 52);
    gl.vertexAttribDivisor(8, 1);
    gl.enableVertexAttribArray(9);
    gl.vertexAttribPointer(9, 2, gl.FLOAT, false, strideStar, 56);
    gl.vertexAttribDivisor(9, 1);
    gl.bindVertexArray(null);

    // Smoke instancing: pos(3), size(1), rotation(1), opacity(1), layer(1), color(3), evolution(3)
    gl.bindVertexArray(vaoSmoke);
    gl.bindBuffer(gl.ARRAY_BUFFER, smokeCorners);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
    gl.bindBuffer(gl.ARRAY_BUFFER, smokeBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, MAX_SMOKE * SMOKE_FLOATS * 4, gl.DYNAMIC_DRAW);
    const strideSmoke = SMOKE_FLOATS * 4;
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, strideSmoke, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, strideSmoke, 12);
    gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, strideSmoke, 16);
    gl.vertexAttribDivisor(3, 1);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 1, gl.FLOAT, false, strideSmoke, 20);
    gl.vertexAttribDivisor(4, 1);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 1, gl.FLOAT, false, strideSmoke, 24);
    gl.vertexAttribDivisor(5, 1);
    gl.enableVertexAttribArray(6);
    gl.vertexAttribPointer(6, 3, gl.FLOAT, false, strideSmoke, 28);
    gl.vertexAttribDivisor(6, 1);
    gl.enableVertexAttribArray(7);
    gl.vertexAttribPointer(7, 3, gl.FLOAT, false, strideSmoke, 40);
    gl.vertexAttribDivisor(7, 1);
    gl.bindVertexArray(null);

    this.ready = true;
  }

  static async create(canvas: HTMLCanvasElement): Promise<ShowRenderer> {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      throw new Error('webgl2-unavailable');
    }
    const renderer = new ShowRenderer(canvas, gl);
    await renderer.loadAssets();
    renderer.resize();
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    return renderer;
  }

  private async loadAssets(): Promise<void> {
    const gl = this.gl;
    this.fallbackCityTex = createTextureFromImage(gl, makeFallbackPlate(), true);
    const [portraitTex, smoke0, smoke1, smoke2, smoke3] = await Promise.all([
      this.loadPlateTexture(DEFAULT_BACKDROP.plate),
      loadImage('/assets/smoke_0.png'),
      loadImage('/assets/smoke_1.png'),
      loadImage('/assets/smoke_2.png'),
      loadImage('/assets/smoke_3.png'),
    ]);
    this.cityTexPortrait = portraitTex ?? this.fallbackCityTex;
    this.cityTexWide = this.cityTexPortrait;

    const smokeImages: TexImageSource[] = [
      smoke0 ?? makeFallbackSmoke(0),
      smoke1 ?? makeFallbackSmoke(1),
      smoke2 ?? makeFallbackSmoke(2),
      smoke3 ?? makeFallbackSmoke(3),
    ];
    const texture = gl.createTexture();
    if (!texture) throw new Error('Unable to create smoke texture array');
    this.smokeTex = texture;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage3D(
      gl.TEXTURE_2D_ARRAY,
      0,
      gl.RGBA8,
      512,
      512,
      4,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      null,
    );
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    for (let i = 0; i < smokeImages.length; i += 1) {
      gl.texSubImage3D(
        gl.TEXTURE_2D_ARRAY,
        0,
        0,
        0,
        i,
        512,
        512,
        1,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        smokeImages[i],
      );
    }
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  }

  setBackdropGain(value: number): void {
    this.exposureScale = value;
  }

  setSkyLighting({ skyBrightness = 100, skyTint = 'auto', skyGlowBrightness = 100, skyGlowTint = 'auto' }: SkyLighting): void {
    this.skyBrightness = skyBrightness / 100;
    this.skyTint = skyTintFromHex(skyTint);
    this.skyGlowBrightness = skyGlowBrightness / 100;
    this.skyGlowTint = skyTintFromHex(skyGlowTint);
  }

  private async loadPlateTexture(path: string): Promise<WebGLTexture | null> {
    const cached = this.cityTextures.get(path);
    if (cached) return cached;
    const image = await loadImage(path);
    // Idle loading and the first queued show can request the same atlas.
    const existing = this.cityTextures.get(path);
    if (existing) return existing;
    if (!image) return this.fallbackCityTex;
    const texture = createTextureFromImage(this.gl, image, true);
    this.cityTextures.set(path, texture);
    return texture;
  }

  async preloadBackdrop(spec: BackdropSpec): Promise<void> {
    await Promise.all([...new Set([spec.plate, spec.plateWide])].map(path => this.loadPlateTexture(path)));
  }

  async setBackdrop(spec: BackdropSpec, isCurrent?: () => boolean): Promise<boolean> {
    const token = ++this.backdropToken;
    if (spec.id === this.backdrop.id) return true;
    const [portrait, wide] = await Promise.all([
      this.loadPlateTexture(spec.plate),
      spec.plate === spec.plateWide ? null : this.loadPlateTexture(spec.plateWide),
    ]);
    if (token !== this.backdropToken || (isCurrent && !isCurrent())) return false;
    if (!portrait) return false;
    this.backdrop = spec;
    this.cityTexPortrait = portrait;
    this.cityTexWide = wide ?? portrait;
    return true;
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(rect.width * dpr));
    const height = Math.max(1, Math.round(rect.height * dpr));
    if (width === this.pixelWidth && height === this.pixelHeight) return;
    this.pixelWidth = width;
    this.pixelHeight = height;
    this.canvas.width = width;
    this.canvas.height = height;

    try {
      this.createTargets(width, height, this.hdr);
    } catch {
      this.hdr = false;
      this.disposeTargets();
      this.createTargets(width, height, false);
    }
  }

  private createTargets(width: number, height: number, hdr: boolean): void {
    this.disposeTargets();
    this.sceneRT = new RenderTarget(this.gl, width, height, hdr);
    let w = Math.max(1, width >> 1);
    let h = Math.max(1, height >> 1);
    for (let i = 0; i < BLOOM_LEVELS; i += 1) {
      this.bloomRTs.push(new RenderTarget(this.gl, w, h, hdr));
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
    }
  }

  private disposeTargets(): void {
    this.sceneRT?.dispose();
    this.sceneRT = null;
    for (const target of this.bloomRTs) target.dispose();
    this.bloomRTs = [];
  }

  private cityLayout(aspect: number): CityLayout {
    const wide = aspect > 0.9 ? 1 : 0;
    const height = this.backdrop.skyline[wide];
    const ratio = wide ? this.backdrop.plateWideAspect : this.backdrop.plateAspect;
    return { height, width: Math.max(height * ratio, aspect), wide };
  }

  private cameraState(sim: ShowSimulation): { camera: CameraState; aspect: number } {
    const rect = this.canvas;
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    const aspect = width / height;
    const horizon = this.backdrop.beach && aspect > 0.9 ? 0.21 : this.backdrop.horizon;
    const tanHalf = Math.tan((CAMERA_FOV * Math.PI) / 360);
    const tanPitch = (0.5 - horizon) * 2 * tanHalf;
    const baseEyeY = this.backdrop.launchY - 0.05;
    const eye: [number, number, number] = [sim.shakeX, baseEyeY + sim.shakeY, sim.cameraZ];
    const target: [number, number, number] = [
      sim.shakeX * 0.35,
      baseEyeY + tanPitch * sim.cameraZ,
      0,
    ];
    let fx = target[0] - eye[0];
    let fy = target[1] - eye[1];
    let fz = target[2] - eye[2];
    const fl = Math.hypot(fx, fy, fz) || 1;
    fx /= fl;
    fy /= fl;
    fz /= fl;
    let rx = -fz;
    let ry = 0;
    let rz = fx;
    const rl = Math.hypot(rx, ry, rz) || 1;
    rx /= rl;
    rz /= rl;
    const ux = ry * fz - rz * fy;
    const uy = rz * fx - rx * fz;
    const uz = rx * fy - ry * fx;
    return {
      aspect,
      camera: {
        eye,
        right: [rx, ry, rz],
        up: [ux, uy, uz],
        forward: [fx, fy, fz],
        waterY: baseEyeY - EYE_ABOVE_WATER,
        horizon,
      },
    };
  }

  render(sim: ShowSimulation, background?: ShowSimulation): void {
    this.resize();
    const gl = this.gl;
    const sceneRT = this.sceneRT;
    if (!sceneRT) return;

    const foreground = sim.hasEffects;
    const { aspect, camera } = this.cameraState(foreground ? sim : background ?? sim);
    const projection = perspective(CAMERA_FOV, aspect, 0.1, 200);
    const view = lookAt(
      camera.eye[0],
      camera.eye[1],
      camera.eye[2],
      camera.eye[0] + camera.forward[0],
      camera.eye[1] + camera.forward[1],
      camera.eye[2] + camera.forward[2],
    );
    const viewProj = multiply(projection, view);
    const focal = sceneRT.height / (2 * Math.tan((CAMERA_FOV * Math.PI) / 360));

    this.burstLights.update(sim, viewProj.m, background);
    if (!foreground && !background) {
      this.renderComposite(camera, aspect, true);
      return;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, sceneRT.framebuffer);
    gl.viewport(0, 0, sceneRT.width, sceneRT.height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (background) this.renderSmoke(background, viewProj.m, sceneRT.width, sceneRT.height, focal);
    if (foreground) this.renderSmoke(sim, viewProj.m, sceneRT.width, sceneRT.height, focal);
    gl.blendFunc(gl.ONE, gl.ONE);
    if (background) this.renderStars(background, viewProj.m, sceneRT.width, sceneRT.height, focal);
    if (foreground) this.renderStars(sim, viewProj.m, sceneRT.width, sceneRT.height, focal);

    this.renderBloom();
    this.renderComposite(camera, aspect, false);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }

  private renderStars(
    sim: ShowSimulation,
    viewProj: Float32Array,
    width: number,
    height: number,
    focal: number,
  ): void {
    const gl = this.gl;
    const count = this.buildStarData(sim);
    if (!count) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.starBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.starData.subarray(0, count * STAR_FLOATS));
    gl.bindVertexArray(this.vaoStar);

    gl.useProgram(this.progStarGlow);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.progStarGlow, 'uViewProj'), false, viewProj);
    gl.uniform2f(gl.getUniformLocation(this.progStarGlow, 'uResolution'), width, height);
    gl.uniform1f(gl.getUniformLocation(this.progStarGlow, 'uFocal'), focal);
    gl.uniform1f(gl.getUniformLocation(this.progStarGlow, 'uTime'), sim.time);
    gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, count);

    gl.useProgram(this.progStar);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.progStar, 'uViewProj'), false, viewProj);
    gl.uniform2f(gl.getUniformLocation(this.progStar, 'uResolution'), width, height);
    gl.uniform1f(gl.getUniformLocation(this.progStar, 'uFocal'), focal);
    gl.uniform1f(gl.getUniformLocation(this.progStar, 'uTime'), sim.time);
    gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, count);
  }

  private renderSmoke(sim: ShowSimulation, viewProj: Float32Array, width: number, height: number, focal: number): void {
    if (!this.smokeTex) return;
    const gl = this.gl;
    const count = this.buildSmokeData(sim, viewProj);
    if (!count) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.smokeBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.smokeData.subarray(0, count * SMOKE_FLOATS));
    gl.useProgram(this.progSmoke);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.progSmoke, 'uViewProj'), false, viewProj);
    gl.uniform2f(gl.getUniformLocation(this.progSmoke, 'uResolution'), width, height);
    gl.uniform1f(gl.getUniformLocation(this.progSmoke, 'uFocal'), focal);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.smokeTex);
    gl.uniform1i(gl.getUniformLocation(this.progSmoke, 'uSmoke'), 0);
    gl.bindVertexArray(this.vaoSmoke);
    gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, count);
  }

  private buildStarData(sim: ShowSimulation): number {
    const data = this.starData;
    const intensityScale = 1.5 * sim.lightGain;
    let count = 0;
    const push = (
      x: number,
      y: number,
      z: number,
      vx: number,
      vy: number,
      vz: number,
      rgb: [number, number, number],
      size: number,
      intensity: number,
      trail: number,
      age: number,
      seed: number,
      streak = 0,
      bendX = 0,
      bendY = 0,
    ): void => {
      if (count >= MAX_STARS || intensity <= 0.02) return;
      const base = count * STAR_FLOATS;
      data[base] = x - vx * trail;
      data[base + 1] = y - vy * trail;
      data[base + 2] = z - vz * trail;
      data[base + 3] = x;
      data[base + 4] = y;
      data[base + 5] = z;
      data[base + 6] = rgb[0];
      data[base + 7] = rgb[1];
      data[base + 8] = rgb[2];
      data[base + 9] = size * 0.82;
      data[base + 10] = intensity * intensityScale;
      data[base + 11] = age;
      data[base + 12] = seed;
      data[base + 13] = streak;
      data[base + 14] = bendX;
      data[base + 15] = bendY;
      count += 1;
    };

    for (const shell of sim.shells) {
      push(
        shell.x,
        shell.y,
        shell.z,
        shell.vx,
        shell.vy,
        shell.vz,
        shell.rgb,
        shell.size,
        shell.intensity,
        shell.trail,
        0,
        shell.seed,
      );
    }
    const live = sim.isLive;
    for (const star of sim.stars) {
      if (!star.active) continue;
      // Boost individual text points without overexposing the city or the flash.
      let gain = 1;
      if (!star.hold) gain = live ? 0.65 : 0.24;
      else if (live && star.life > 0.5) gain = 2.35;
      if (star.spherical) {
        // Invert the same drag law back to the oldest visible point. Never
        // extend a newborn star's tail through the centre of the burst.
        const age = Math.min(star.age, star.trail);
        const drag = star.sphereDrag ?? SPHERE_DRAG;
        // Long trails need several chords to follow their turn into the fall.
        const segments = star.sphereDrag === undefined ? 1 : Math.max(1, Math.ceil(age / 0.86));
        const step = age / segments;
        const travel = Math.expm1(drag * step) / drag;
        const rewind = 1 + drag * travel;
        const fall = -GRAVITY * star.gravity / drag;
        let { x, y, z, vx, vy, vz } = star;
        let intensity = star.intensity * gain;
        for (let i = 0; i < segments; i += 1) {
          const dx = vx * travel;
          const dy = (vy - fall) * travel + fall * step;
          const dz = vz * travel;
          push(x, y, z, dx, dy, dz, star.rgb, star.size, intensity, 1,
            star.age / star.life, star.seed, star.streak);
          x -= dx;
          y -= dy;
          z -= dz;
          vx *= rewind;
          vy = fall + (vy - fall) * rewind;
          vz *= rewind;
          intensity *= 0.66;
        }
        continue;
      }
      let bendX = 0;
      let bendY = 0;
      if (!star.hold && live) {
        const trail = star.trail;
        const k = 1.65;
        const sag = trail * (1 - (Math.exp(k * trail) - 1) / (k * trail));
        const gravity = 9.80665 * (star.gravity ?? 1);
        bendX = sag * star.vx;
        bendY = sag * (star.vy + gravity / k);
      }
      push(
        star.x,
        star.y,
        star.z,
        star.vx,
        star.vy,
        star.vz,
        star.rgb,
        star.size,
        star.intensity * gain,
        star.trail,
        star.age / Math.max(0.001, star.life),
        star.seed,
        star.streak ?? 0,
        bendX,
        bendY,
      );
    }
    for (const spark of sim.sparks) {
      if (!spark.active) continue;
      push(
        spark.x,
        spark.y,
        spark.z,
        spark.vx,
        spark.vy,
        spark.vz,
        spark.rgb,
        spark.size,
        spark.intensity,
        spark.trail,
        spark.age / Math.max(0.001, spark.life),
        spark.life % 1,
      );
    }
    return count;
  }

  private buildSmokeData(sim: ShowSimulation, viewProj: Float32Array): number {
    const { positions, colors } = this.burstLights;
    const aspect = this.canvas.width / this.canvas.height;
    const data = this.smokeData;
    let count = 0;
    const ambient = [0.042, 0.046, 0.051];
    for (const puff of sim.smoke) {
      if (puff.opacity <= 0.001 || count >= MAX_SMOKE) continue;
      const center = projectPoint(viewProj, puff.x, puff.y, puff.z);
      if (center.w <= 0) continue;
      const u = 0.5 + center.x / (2 * center.w);
      const v = 0.5 + center.y / (2 * center.w);
      const base = count * SMOKE_FLOATS;
      data[base] = puff.x;
      data[base + 1] = puff.y;
      data[base + 2] = puff.z;
      data[base + 3] = puff.size;
      data[base + 4] = puff.rotation;
      data[base + 5] = puff.opacity;
      data[base + 6] = puff.variant;
      for (let c = 0; c < 3; c++) data[base + 7 + c] = ambient[c];
      for (let i = 0; i < 6; i++) {
        const dx = (u - positions[2 * i]) * aspect;
        const dy = v - positions[2 * i + 1];
        const scatter = 0.48 / (1 + 150 * (dx * dx + dy * dy));
        for (let c = 0; c < 3; c++) data[base + 7 + c] += colors[i * 3 + c] * scatter;
      }
      data[base + 10] = puff.age;
      data[base + 11] = puff.age / puff.life;
      data[base + 12] = puff.phase;
      count += 1;
    }
    return count;
  }

  private renderBloom(): void {
    const gl = this.gl;
    const sceneRT = this.sceneRT;
    if (!sceneRT) return;
    gl.disable(gl.BLEND);
    gl.useProgram(this.progDown);
    let source = sceneRT;
    for (let i = 0; i < this.bloomRTs.length; i += 1) {
      const target = this.bloomRTs[i];
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
      gl.viewport(0, 0, target.width, target.height);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, source.texture);
      gl.uniform1i(gl.getUniformLocation(this.progDown, 'uTex'), 0);
      gl.uniform2f(gl.getUniformLocation(this.progDown, 'uTexel'), 1 / source.width, 1 / source.height);
      gl.bindVertexArray(this.vaoFull);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      source = target;
    }

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(this.progUp);
    for (let i = this.bloomRTs.length - 1; i > 0; i -= 1) {
      const target = this.bloomRTs[i - 1];
      const src = this.bloomRTs[i];
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
      gl.viewport(0, 0, target.width, target.height);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, src.texture);
      gl.uniform1i(gl.getUniformLocation(this.progUp, 'uTex'), 0);
      gl.uniform2f(gl.getUniformLocation(this.progUp, 'uTexel'), 1 / src.width, 1 / src.height);
      gl.bindVertexArray(this.vaoFull);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.disable(gl.BLEND);
  }

  private renderComposite(camera: CameraState, aspect: number, idle: boolean): void {
    const gl = this.gl;
    const sceneRT = this.sceneRT;
    const bloom = this.bloomRTs[0];
    const layout = this.cityLayout(aspect);
    const city = (layout.wide ? this.cityTexWide : this.cityTexPortrait) ?? this.fallbackCityTex;
    if (!sceneRT || !bloom || !city) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.BLEND);
    gl.useProgram(this.progComposite);
    const program = this.progComposite;
    const set1f = (name: string, value: number): void => {
      gl.uniform1f(gl.getUniformLocation(program, name), value);
    };
    const set2f = (name: string, x: number, y: number): void => {
      gl.uniform2f(gl.getUniformLocation(program, name), x, y);
    };
    const set3f = (name: string, x: number, y: number, z: number): void => {
      gl.uniform3f(gl.getUniformLocation(program, name), x, y, z);
    };

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, city);
    gl.uniform1i(gl.getUniformLocation(program, 'uCity'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, sceneRT.texture);
    gl.uniform1i(gl.getUniformLocation(program, 'uScene'), 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, bloom.texture);
    gl.uniform1i(gl.getUniformLocation(program, 'uBloom'), 2);

    set2f('uResolution', this.canvas.width, this.canvas.height);
    const spec = this.backdrop;
    gl.uniform1i(gl.getUniformLocation(program, 'uBeach'), Number(Boolean(spec.beach)));
    gl.uniform1i(gl.getUniformLocation(program, 'uIdle'), Number(idle));
    gl.uniform2fv(gl.getUniformLocation(program, 'uLightPos[0]'), this.burstLights.positions);
    gl.uniform3fv(gl.getUniformLocation(program, 'uLightRGB[0]'), this.burstLights.colors);
    set1f('uTime', performance.now() / 1000);
    set1f('uLamps', spec.lamps);
    set1f('uRoughness', spec.roughness);
    set1f('uCurrent', spec.current);
    set1f('uExposure', BASE_EXPOSURE * this.exposureScale);

    set3f('uCamRight', camera.right[0], camera.right[1], camera.right[2]);
    set3f('uCamUp', camera.up[0], camera.up[1], camera.up[2]);
    set3f('uCamForward', camera.forward[0], camera.forward[1], camera.forward[2]);
    set3f('uEye', camera.eye[0], camera.eye[1], camera.eye[2]);
    set1f('uTanHalf', Math.tan((CAMERA_FOV * Math.PI) / 360));
    set1f('uAspect', aspect);
    set1f('uWaterY', camera.waterY);
    set1f('uHorizon', camera.horizon);

    set1f('uCityHeight', layout.height);
    set1f('uCityWidth', layout.width);
    set3f('uSkyTop', spec.skyTop[0], spec.skyTop[1], spec.skyTop[2]);
    set3f('uSkyHorizon', spec.skyHorizon[0], spec.skyHorizon[1], spec.skyHorizon[2]);
    set3f('uWaterHorizon', ...(spec.water?.horizon ?? spec.skyHorizon));
    set3f('uWaterNear', ...(spec.water?.near ?? spec.skyTop));
    set3f('uHorizonGlow', spec.horizonGlow[0], spec.horizonGlow[1], spec.horizonGlow[2]);
    gl.uniform1i(gl.getUniformLocation(program, 'uBlueNight'), Number(Boolean(spec.blueNight)));
    set1f('uSkyGain', spec.skyGain ?? 1);
    set1f('uSkyBrightness', this.skyBrightness);
    gl.uniform4f(gl.getUniformLocation(program, 'uSkyTint'), ...this.skyTint);
    set1f('uSkyGlowBrightness', this.skyGlowBrightness);
    gl.uniform4f(gl.getUniformLocation(program, 'uSkyGlowTint'), ...this.skyGlowTint);

    gl.bindVertexArray(this.vaoFull);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.activeTexture(gl.TEXTURE0);
  }

  dispose(): void {
    this.disposeTargets();
    if (this.fallbackCityTex) this.gl.deleteTexture(this.fallbackCityTex);
    this.fallbackCityTex = null;
    for (const texture of this.cityTextures.values()) {
      this.gl.deleteTexture(texture);
    }
    this.cityTextures.clear();
    this.cityTexPortrait = null;
    this.cityTexWide = null;
    if (this.smokeTex) this.gl.deleteTexture(this.smokeTex);
  }
}
