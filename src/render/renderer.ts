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
import { BACKDROP_ASPECT, CAMERA_FOV } from '../firework/types';
import { DEFAULT_BACKDROP, type BackdropSpec } from '../backdrops';
import type { ShowSimulation } from '../firework/simulation';

const MAX_STARS = 5200;
const MAX_SMOKE = 96;
const STAR_FLOATS = 12;
const SMOKE_FLOATS = 10;
const BLOOM_LEVELS = 5;

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

function makeFallbackBackground(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 1280;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const gradient = ctx.createLinearGradient(0, 0, 0, canvas.height);
  gradient.addColorStop(0, '#03060f');
  gradient.addColorStop(0.55, '#071323');
  gradient.addColorStop(0.62, '#0b2030');
  gradient.addColorStop(0.63, '#02070c');
  gradient.addColorStop(1, '#010306');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  let seed = 1234567;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 220; i += 1) {
    const x = rand() * canvas.width;
    const y = rand() * canvas.height * 0.61;
    const radius = rand() ** 2 * 1.7 + 0.3;
    ctx.fillStyle = `rgba(220, 235, 255, ${0.18 + rand() * 0.65})`;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(190, 215, 255, 0.9)';
  ctx.beginPath();
  ctx.arc(canvas.width * 0.3, canvas.height * 0.15, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(4, 8, 14, 0.96)';
  for (let x = 0; x < canvas.width; x += 16) {
    const h = 16 + rand() * 42;
    ctx.fillRect(x, canvas.height * 0.62 - h, 15, h + 3);
  }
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

  private bgTex: WebGLTexture | null = null;
  private readonly bgTextures = new Map<string, WebGLTexture>();
  private backdrop: BackdropSpec = DEFAULT_BACKDROP;
  private horizonBase = DEFAULT_BACKDROP.horizon;
  private backdropToken = 0;
  private bgGain = 1.3;
  private smokeTex: WebGLTexture | null = null;

  private pixelWidth = 0;
  private pixelHeight = 0;
  private horizon = DEFAULT_BACKDROP.horizon;

  readonly ready: boolean;

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext) {
    this.canvas = canvas;
    this.gl = gl;

    const halfLinear = Boolean(gl.getExtension('OES_texture_half_float_linear'));
    const colorFloat = Boolean(gl.getExtension('EXT_color_buffer_float'));
    this.hdr = colorFloat && halfLinear;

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

    // Star instancing: prev(3), pos(3), color(3), size(1), intensity(1), age(1)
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
    gl.bindVertexArray(null);

    // Smoke instancing: pos(3), size(1), rotation(1), opacity(1), layer(1), color(3)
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
    const [bg, smoke0, smoke1, smoke2, smoke3] = await Promise.all([
      loadImage(DEFAULT_BACKDROP.asset),
      loadImage('/assets/smoke_0.png'),
      loadImage('/assets/smoke_1.png'),
      loadImage('/assets/smoke_2.png'),
      loadImage('/assets/smoke_3.png'),
    ]);

    const bgTexture = createTextureFromImage(gl, bg ?? makeFallbackBackground());
    this.bgTextures.set(DEFAULT_BACKDROP.id, bgTexture);
    this.bgTex = bgTexture;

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
    this.bgGain = value;
  }

  async setBackdrop(spec: BackdropSpec): Promise<boolean> {
    const token = ++this.backdropToken;
    if (spec.id === this.backdrop.id) return true;
    let texture = this.bgTextures.get(spec.id);
    if (!texture) {
      const image = await loadImage(spec.asset);
      if (token !== this.backdropToken) return false;
      if (!image) return false;
      texture = createTextureFromImage(this.gl, image);
      this.bgTextures.set(spec.id, texture);
    }
    if (token !== this.backdropToken) return false;
    this.backdrop = spec;
    this.horizonBase = spec.horizon;
    this.bgTex = texture;
    this.horizon = this.computeHorizon(this.pixelWidth, this.pixelHeight);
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

  render(sim: ShowSimulation): void {
    this.currentSim = sim;
    this.resize();
    const gl = this.gl;
    const sceneRT = this.sceneRT;
    if (!sceneRT) return;

    const aspect = sceneRT.width / sceneRT.height;
    const projection = perspective(CAMERA_FOV, aspect, 0.1, 200);
    const eyeX = sim.shakeX;
    const eyeY = sim.cameraY + sim.shakeY;
    const eyeZ = sim.cameraZ;
    const view = lookAt(eyeX, eyeY, eyeZ, sim.shakeX * 0.35, sim.cameraY, 0);
    const viewProj = multiply(projection, view);
    const focal = sceneRT.height / (2 * Math.tan((CAMERA_FOV * Math.PI) / 360));

    const flashClip = projectPoint(viewProj.m, sim.flashX, sim.flashY, 0);
    const flashW = Math.max(0.001, flashClip.w);
    const flashUv: [number, number] = [
      (flashClip.x / flashW) * 0.5 + 0.5,
      (flashClip.y / flashW) * 0.5 + 0.5,
    ];
    this.horizon = this.computeHorizon(sceneRT.width, sceneRT.height);

    gl.bindFramebuffer(gl.FRAMEBUFFER, sceneRT.framebuffer);
    gl.viewport(0, 0, sceneRT.width, sceneRT.height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);

    this.renderSmoke(viewProj.m, sceneRT.width, sceneRT.height, focal);
    this.renderStars(viewProj.m, sceneRT.width, sceneRT.height, focal, sim.time);

    this.renderBloom();
    this.renderComposite(flashUv, sim);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }

  private renderStars(
    viewProj: Float32Array,
    width: number,
    height: number,
    focal: number,
    time: number,
  ): void {
    const gl = this.gl;
    const count = this.buildStarData();
    if (!count) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.starBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.starData.subarray(0, count * STAR_FLOATS));
    gl.bindVertexArray(this.vaoStar);

    gl.useProgram(this.progStarGlow);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.progStarGlow, 'uViewProj'), false, viewProj);
    gl.uniform2f(gl.getUniformLocation(this.progStarGlow, 'uResolution'), width, height);
    gl.uniform1f(gl.getUniformLocation(this.progStarGlow, 'uFocal'), focal);
    gl.uniform1f(gl.getUniformLocation(this.progStarGlow, 'uTime'), time);
    gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, count);

    gl.useProgram(this.progStar);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.progStar, 'uViewProj'), false, viewProj);
    gl.uniform2f(gl.getUniformLocation(this.progStar, 'uResolution'), width, height);
    gl.uniform1f(gl.getUniformLocation(this.progStar, 'uFocal'), focal);
    gl.uniform1f(gl.getUniformLocation(this.progStar, 'uTime'), time);
    gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, count);
  }

  private renderSmoke(viewProj: Float32Array, width: number, height: number, focal: number): void {
    if (!this.smokeTex) return;
    const gl = this.gl;
    const count = this.buildSmokeData();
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

  private buildStarData(): number {
    const sim = this.currentSim;
    if (!sim) return 0;
    const data = this.starData;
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
      data[base + 9] = size;
      data[base + 10] = intensity;
      data[base + 11] = age;
      count += 1;
    };

    if (sim.shell) {
      push(
        sim.shell.x,
        sim.shell.y,
        sim.shell.z,
        sim.shell.vx,
        sim.shell.vy,
        sim.shell.vz,
        sim.shell.rgb,
        sim.shell.size,
        sim.shell.intensity,
        sim.shell.trail,
        0,
      );
    }
    for (const star of sim.stars) {
      if (!star.active) continue;
      push(
        star.x,
        star.y,
        star.z,
        star.vx,
        star.vy,
        star.vz,
        star.rgb,
        star.size,
        star.intensity,
        star.trail,
        star.age / Math.max(0.001, star.life),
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
      );
    }
    return count;
  }

  private buildSmokeData(): number {
    const sim = this.currentSim;
    if (!sim) return 0;
    const data = this.smokeData;
    let count = 0;
    const cool: [number, number, number] = [0.1, 0.16, 0.27];
    const warm: [number, number, number] = [0.75, 0.4, 0.2];
    for (const puff of sim.smoke) {
      if (!puff.active || puff.opacity <= 0.001 || count >= MAX_SMOKE) continue;
      const base = count * SMOKE_FLOATS;
      const w = puff.warm;
      data[base] = puff.x;
      data[base + 1] = puff.y;
      data[base + 2] = puff.z;
      data[base + 3] = puff.size;
      data[base + 4] = puff.rotation;
      data[base + 5] = puff.opacity;
      data[base + 6] = puff.variant;
      data[base + 7] = cool[0] * (1 - w) + warm[0] * w;
      data[base + 8] = cool[1] * (1 - w) + warm[1] * w;
      data[base + 9] = cool[2] * (1 - w) + warm[2] * w;
      count += 1;
    }
    return count;
  }

  private currentSim: ShowSimulation | null = null;

  setSimulation(sim: ShowSimulation): void {
    this.currentSim = sim;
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

  private renderComposite(flashUv: [number, number], sim: ShowSimulation): void {
    const gl = this.gl;
    const sceneRT = this.sceneRT;
    const bloom = this.bloomRTs[0];
    if (!sceneRT || !bloom || !this.bgTex) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.BLEND);
    gl.useProgram(this.progComposite);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
    gl.uniform1i(gl.getUniformLocation(this.progComposite, 'uBg'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, sceneRT.texture);
    gl.uniform1i(gl.getUniformLocation(this.progComposite, 'uScene'), 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, bloom.texture);
    gl.uniform1i(gl.getUniformLocation(this.progComposite, 'uBloom'), 2);

    gl.uniform2f(
      gl.getUniformLocation(this.progComposite, 'uResolution'),
      this.canvas.width,
      this.canvas.height,
    );
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uTime'), sim.time);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uExposure'), 0.9);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uHorizon'), this.horizon);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uBgAspect'), BACKDROP_ASPECT);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uBgGain'), this.bgGain);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uFlash'), Math.min(2.2, sim.flash));
    gl.uniform2f(gl.getUniformLocation(this.progComposite, 'uFlashPos'), flashUv[0], flashUv[1]);
    gl.uniform3f(gl.getUniformLocation(this.progComposite, 'uFlashColor'), 1.0, 0.72, 0.42);
    gl.bindVertexArray(this.vaoFull);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.activeTexture(gl.TEXTURE0);
  }

  private computeHorizon(width: number, height: number): number {
    const aspect = width / height;
    if (aspect > BACKDROP_ASPECT) {
      return 0.5 - (0.5 - this.horizonBase) * (aspect / BACKDROP_ASPECT);
    }
    return this.horizonBase;
  }

  dispose(): void {
    this.disposeTargets();
    for (const texture of this.bgTextures.values()) {
      this.gl.deleteTexture(texture);
    }
    this.bgTextures.clear();
    this.bgTex = null;
    if (this.smokeTex) this.gl.deleteTexture(this.smokeTex);
  }
}
