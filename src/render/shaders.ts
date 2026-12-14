export const fullscreenVert = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export const starVert = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec3 aPrev;
layout(location = 2) in vec3 aPos;
layout(location = 3) in vec3 aColor;
layout(location = 4) in float aSize;
layout(location = 5) in float aIntensity;
layout(location = 6) in float aAge;

uniform mat4 uViewProj;
uniform vec2 uResolution;
uniform float uFocal;

out vec2 vUv;
out vec3 vColor;
out float vIntensity;
out float vSeed;
out float vAge;
out float vHead;

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

void main() {
  vec4 c0 = uViewProj * vec4(aPrev, 1.0);
  vec4 c1 = uViewProj * vec4(aPos, 1.0);
  vec2 tailPx = (c0.xy / max(c0.w, 0.001)) * 0.5 + 0.5;
  vec2 headPx = (c1.xy / max(c1.w, 0.001)) * 0.5 + 0.5;
  tailPx *= uResolution;
  headPx *= uResolution;

  vec2 delta = headPx - tailPx;
  float lenPx = length(delta);
  vec2 dir = lenPx > 0.001 ? delta / lenPx : vec2(0.0, 1.0);
  vec2 normal = vec2(-dir.y, dir.x);

  float depth = max(c1.w, 0.1);
  float widthPx = clamp(aSize * uFocal / depth, 0.9, 6.0);
  float seed = hash11(float(gl_InstanceID) + 1.0);
  // Burning stars keep a compact body; long motion becomes a short ember tail.
  float streakPx = min(lenPx, widthPx * (1.6 + seed * 1.6));
  float capPx = widthPx * 0.3;
  float t = aCorner.y * 0.5 + 0.5;
  float headT = streakPx / max(0.001, streakPx + capPx);

  vec2 posPx =
    headPx +
    dir * (-streakPx + (streakPx + capPx) * t) +
    normal * (aCorner.x * widthPx * 0.55);

  vec2 ndc = posPx / uResolution * 2.0 - 1.0;
  gl_Position = vec4(ndc, 0.0, 1.0);
  vUv = vec2(aCorner.x, t);
  vColor = aColor;
  vIntensity = aIntensity;
  vSeed = seed;
  vAge = aAge;
  vHead = headT;
}
`;

export const starFrag = /* glsl */ `#version 300 es
precision highp float;
uniform float uTime;
in vec2 vUv;
in vec3 vColor;
in float vIntensity;
in float vSeed;
in float vAge;
in float vHead;
out vec4 outColor;

void main() {
  float across = vUv.x;
  float along = vUv.y;
  float dAlong = along - vHead;
  float radial = length(vec2(across * 0.95, dAlong * 1.8));
  float core = exp(-radial * radial * 7.5);
  float tailT = clamp((vHead - along) / max(vHead, 0.001), 0.0, 1.0);
  float tail = exp(-across * across * 9.0) * pow(1.0 - tailT, 2.4) * 0.45;
  float edge = 1.0 - smoothstep(0.66, 1.0, abs(across));
  float flicker = 0.58 + 0.42 * sin(uTime * (14.0 + vSeed * 29.0) + vSeed * 61.0);
  float sputter = pow(max(0.0, sin(uTime * (7.0 + vSeed * 11.0) + vSeed * 31.0)), 30.0);
  float burn = 0.67 + 0.33 * sin(uTime * (0.8 + vSeed * 2.2) + vSeed * 53.0);
  float energy = (core * 1.05 + tail) * edge * flicker * burn;
  energy += sputter * core * 0.5;
  float heat = exp(-vAge * 45.0);
  vec3 hot = vec3(1.0, 0.96, 0.88);
  vec3 color = mix(vColor, hot, clamp(heat * 0.85 + core * 0.3 + sputter * 0.45, 0.0, 0.92))
    * vIntensity * energy;
  outColor = vec4(color, 1.0);
}
`;

export const starGlowVert = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec3 aPrev;
layout(location = 2) in vec3 aPos;
layout(location = 3) in vec3 aColor;
layout(location = 4) in float aSize;
layout(location = 5) in float aIntensity;
layout(location = 6) in float aAge;

uniform mat4 uViewProj;
uniform vec2 uResolution;
uniform float uFocal;
uniform float uTime;

out vec2 vUv;
out vec3 vColor;
out float vIntensity;
out float vSeed;
out float vAge;

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

void main() {
  vec4 c0 = uViewProj * vec4(aPrev, 1.0);
  vec4 c1 = uViewProj * vec4(aPos, 1.0);
  vec2 tailPx = (c0.xy / max(c0.w, 0.001)) * 0.5 + 0.5;
  vec2 headPx = (c1.xy / max(c1.w, 0.001)) * 0.5 + 0.5;
  tailPx *= uResolution;
  headPx *= uResolution;
  vec2 delta = headPx - tailPx;
  float lenPx = length(delta);
  vec2 dir = lenPx > 0.001 ? delta / lenPx : vec2(0.0, 1.0);
  vec2 normal = vec2(-dir.y, dir.x);

  vec2 center = c1.xy / max(c1.w, 0.001) * 0.5 + 0.5;
  float depth = max(c1.w, 0.1);
  float widthPx = clamp(aSize * uFocal / depth, 0.9, 6.0);
  float seed = hash11(float(gl_InstanceID) + 1.0);
  float stretch = smoothstep(0.5, 5.0, lenPx);
  float haloPx = widthPx * (1.5 + seed * 1.0) + 1.5;
  haloPx *= 0.9 + 0.1 * sin(uTime * (9.0 + seed * 13.0) + seed * 41.0);
  vec2 offsetPx =
    dir * (aCorner.y * haloPx * 0.5 * (1.0 + stretch * 0.8)) +
    normal * (aCorner.x * haloPx * 0.5);
  vec2 ndc = center * 2.0 - 1.0 + offsetPx / uResolution * 2.0;

  gl_Position = vec4(ndc, 0.0, 1.0);
  vUv = aCorner;
  vColor = aColor;
  vIntensity = aIntensity;
  vSeed = seed;
  vAge = aAge;
}
`;

export const starGlowFrag = /* glsl */ `#version 300 es
precision highp float;
uniform float uTime;
in vec2 vUv;
in vec3 vColor;
in float vIntensity;
in float vSeed;
in float vAge;
out vec4 outColor;

void main() {
  float r2 = dot(vUv, vUv);
  float edge = 1.0 - smoothstep(0.52, 1.0, r2);
  float core = exp(-r2 * 4.2) * 0.34;
  float halo = exp(-r2 * 1.5) * 0.13;
  float flicker = 0.58 + 0.42 * sin(uTime * (14.0 + vSeed * 29.0) + vSeed * 61.0);
  float energy = (core + halo) * edge * flicker;
  vec3 color = vColor * vIntensity * energy * 0.065;
  outColor = vec4(color, 1.0);
}
`;

export const smokeVert = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec3 aPos;
layout(location = 2) in float aSize;
layout(location = 3) in float aRotation;
layout(location = 4) in float aOpacity;
layout(location = 5) in float aLayer;
layout(location = 6) in vec3 aColor;

uniform mat4 uViewProj;
uniform vec2 uResolution;
uniform float uFocal;

out vec2 vUv;
out float vLayer;
out float vOpacity;
out vec3 vColor;

void main() {
  vec4 clip = uViewProj * vec4(aPos, 1.0);
  vec2 center = clip.xy / max(clip.w, 0.001);
  float depth = max(clip.w, 0.1);
  float sizePx = aSize * uFocal / depth;
  vec2 pixelToNdc = vec2(2.0 / uResolution.x, 2.0 / uResolution.y);

  float s = sin(aRotation);
  float c = cos(aRotation);
  vec2 rotated = vec2(
    aCorner.x * c - aCorner.y * s,
    aCorner.x * s + aCorner.y * c
  );
  vec2 ndc = center + rotated * sizePx * 0.5 * pixelToNdc;

  gl_Position = vec4(ndc, 0.0, 1.0);
  vUv = aCorner * 0.5 + 0.5;
  vLayer = aLayer;
  vOpacity = aOpacity;
  vColor = aColor;
}
`;

export const smokeFrag = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform sampler2DArray uSmoke;
in vec2 vUv;
in float vLayer;
in float vOpacity;
in vec3 vColor;
out vec4 outColor;

void main() {
  vec4 texel = texture(uSmoke, vec3(vUv, vLayer));
  float alpha = texel.a * vOpacity;
  outColor = vec4(vColor * alpha, 0.0);
}
`;

export const downFrag = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uTexel;
in vec2 vUv;
out vec4 outColor;

void main() {
  vec2 o = uTexel;
  vec3 color = texture(uTex, vUv + vec2(-o.x, -o.y)).rgb;
  color += texture(uTex, vUv + vec2(o.x, -o.y)).rgb;
  color += texture(uTex, vUv + vec2(-o.x, o.y)).rgb;
  color += texture(uTex, vUv + vec2(o.x, o.y)).rgb;
  outColor = vec4(color * 0.25, 1.0);
}
`;

export const upFrag = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uTexel;
in vec2 vUv;
out vec4 outColor;

void main() {
  vec2 o = uTexel;
  vec3 color = texture(uTex, vUv + vec2(-o.x * 2.0, 0.0)).rgb * 0.0625;
  color += texture(uTex, vUv + vec2(-o.x, o.y)).rgb * 0.125;
  color += texture(uTex, vUv + vec2(0.0, o.y * 2.0)).rgb * 0.0625;
  color += texture(uTex, vUv + vec2(o.x, o.y)).rgb * 0.125;
  color += texture(uTex, vUv + vec2(o.x * 2.0, 0.0)).rgb * 0.0625;
  color += texture(uTex, vUv + vec2(o.x, -o.y)).rgb * 0.125;
  color += texture(uTex, vUv + vec2(0.0, -o.y * 2.0)).rgb * 0.0625;
  color += texture(uTex, vUv + vec2(-o.x, -o.y)).rgb * 0.125;
  color += texture(uTex, vUv).rgb * 0.25;
  outColor = vec4(color, 1.0);
}
`;

export const compositeFrag = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uBg;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform vec2 uResolution;
uniform float uTime;
uniform float uExposure;
uniform float uHorizon;
uniform float uBgAspect;
uniform float uBgGain;
uniform float uFlash;
uniform vec2 uFlashPos;
uniform vec3 uFlashColor;

in vec2 vUv;
out vec4 outColor;

vec3 aces(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec2 waveGrad(vec2 p, float t) {
  vec2 o = vec2(0.0);
  o += vec2(sin(p.x * 1.7 + p.y * 0.6 + t * 1.1),
            sin(p.y * 2.3 - p.x * 0.5 + t * 0.9)) * 0.5;
  o += vec2(sin(p.x * 4.1 - p.y * 1.9 - t * 1.7),
            sin(p.y * 3.7 + p.x * 1.3 + t * 1.4)) * 0.26;
  o += vec2(sin(p.x * 9.3 + p.y * 5.1 + t * 2.6),
            sin(p.y * 8.7 - p.x * 4.3 - t * 2.2)) * 0.13;
  return o;
}

vec2 coverUv(vec2 uv) {
  float screenAspect = uResolution.x / uResolution.y;
  vec2 outUv = uv;
  if (screenAspect > uBgAspect) {
    float scale = uBgAspect / screenAspect;
    outUv.y = (outUv.y - 0.5) * scale + 0.5;
  } else {
    float scale = screenAspect / uBgAspect;
    outUv.x = (outUv.x - 0.5) * scale + 0.5;
  }
  return outUv;
}

void main() {
  vec2 uv = vUv;
  float aspect = uResolution.x / uResolution.y;
  float depthBelow = max(0.0, uHorizon - uv.y);
  float near = smoothstep(0.0, uHorizon, depthBelow);
  float shore = 1.0 - smoothstep(uHorizon - 0.003, uHorizon + 0.0015, uv.y);

  vec2 waveP = vec2(uv.x * aspect, depthBelow * 3.2);
  waveP *= mix(7.0, 2.1, near);
  vec2 wave = waveGrad(waveP, uTime);

  vec2 bgUv = coverUv(uv);
  float breathe = 1.0 - 0.008 * sin(uTime * 0.19);
  bgUv = (bgUv - 0.5) * breathe + 0.5;

  // Animate the photo's baked water: long swell plus fine chop.
  bgUv += wave * (0.001 + 0.0045 * near) * shore;
  bgUv.x += sin(uv.y * 380.0 + uTime * 1.9 + sin(uv.x * 21.0) * 1.4) * 0.0016 * shore;
  bgUv.y += sin(uv.x * 53.0 + uTime * 1.1) * 0.0009 * shore;

  vec3 bg = pow(texture(uBg, bgUv).rgb, vec3(2.2));
  vec3 scene = texture(uScene, uv).rgb;
  vec3 bloom = texture(uBloom, uv).rgb;

  // Planar mirror about the true waterline: x is unchanged and y folds about
  // the horizon. Rough water lets facets at every distance pick the burst up,
  // so the reflection gathers into a long vertical glitter path under each star
  // instead of a crisp upside-down copy.
  float mirrorY = clamp(2.0 * uHorizon - uv.y, 0.0, 1.0);
  float spread = 0.01 + 0.32 * pow(smoothstep(0.0, uHorizon, depthBelow), 1.2);
  float xDrift = wave.x * (0.006 + 0.014 * near) + wave.y * 0.002 * near;
  float mirrorX = clamp(uv.x + xDrift, 0.0, 1.0);

  vec3 reflected = vec3(0.0);
  float reflectedEnergy = 0.0;
  for (int i = 0; i < 7; i += 1) {
    float k = float(i) / 6.0;
    float dy = (k - 0.08) * spread;
    float w = exp(-k * 2.2) + 0.08;
    vec2 suv = vec2(mirrorX, clamp(mirrorY + dy, 0.0, 1.0));
    reflected += texture(uScene, suv).rgb * w;
    reflected += texture(uBloom, suv).rgb * 0.55 * w;
    reflectedEnergy += w;
  }
  reflected /= reflectedEnergy;

  // Wave crests chop the trail into soft, irregular flecks.
  float r1 = 0.5 + 0.5 * sin(depthBelow * 250.0 - uTime * 2.1 + wave.x * 9.0);
  float r2 = 0.5 + 0.5 * sin(depthBelow * 590.0 - uTime * 3.3 + wave.y * 13.0 + sin(uv.x * 37.0) * 2.5);
  float ripple = 0.55 + 0.3 * r1 + 0.15 * r2;

  // Fresnel: grazing light near the horizon, dimmer toward the viewer.
  float grazing = pow(clamp(1.0 - depthBelow / uHorizon, 0.0, 1.0), 1.6);
  float fresnel = mix(0.16, 0.9, grazing);
  vec3 reflection = reflected * ripple * fresnel * vec3(0.86, 0.94, 1.0) * shore;

  // Mirror the baked skyline glow too, so water and city share one reflection axis.
  vec2 envUv = vec2(mirrorX, clamp(2.0 * uHorizon - uv.y + wave.y * 0.003, 0.0, 1.0));
  vec3 envRefl = pow(texture(uBg, coverUv(envUv)).rgb, vec3(2.2));
  envRefl += pow(texture(uBg, coverUv(envUv + vec2(0.0, 0.008))).rgb, vec3(2.2)) * 0.65;
  envRefl += pow(texture(uBg, coverUv(envUv + vec2(0.0, 0.016))).rgb, vec3(2.2)) * 0.35;
  reflection += envRefl * 0.5 * fresnel * shore * vec3(0.5, 0.68, 0.95) * 0.18;

  // Light scattered in the water directly below a bright burst.
  vec3 glow = texture(uBloom, vec2(mirrorX, clamp(mirrorY + 0.045, 0.0, 1.0))).rgb;
  reflection += glow * shore * 0.12 * vec3(0.9, 0.78, 0.72);

  // Sparse twinkling stars in the upper sky.
  vec2 starGrid = uv * vec2(420.0, 740.0);
  vec2 starCell = floor(starGrid);
  vec2 starLocal = fract(starGrid) - 0.5;
  float starHash = hash(starCell);
  float starMask = step(0.986, starHash)
    * smoothstep(0.14, 0.0, length(starLocal))
    * smoothstep(uHorizon + 0.24, uHorizon + 0.34, uv.y)
    * (1.0 - smoothstep(0.05, 0.35, dot(bg, vec3(0.3, 0.5, 0.2))));
  float starTwinkle = 0.45 + 0.55 * sin(uTime * (0.8 + fract(starHash * 7.3) * 2.2) + starHash * 71.0);
  vec3 starTint = mix(vec3(0.7, 0.82, 1.0), vec3(1.0, 0.92, 0.8), fract(starHash * 13.7));
  vec3 skyStars = starTint * starMask * max(0.0, starTwinkle) * 0.32;

  vec3 color = bg * uBgGain + scene + bloom * 0.46 + reflection + skyStars;

  // Shimmer along the bright ribbons of moonlight and city light on the water.
  vec2 glintP = vec2(uv.x * aspect, depthBelow * 3.2);
  glintP *= mix(38.0, 11.0, near);
  vec2 glintWave = waveGrad(glintP, uTime * 1.7);
  float shine = pow(max(0.0, glintWave.x * 0.6 + glintWave.y * 0.8), 6.0);
  float waterLum = dot(bg, vec3(0.3, 0.5, 0.2));
  color += vec3(0.55, 0.7, 1.0) * shine
    * smoothstep(0.012, 0.12, waterLum) * shore * 0.24;

  vec2 flashDelta = (uv - uFlashPos) * vec2(uResolution.x / uResolution.y, 1.0);
  float flashGlow = exp(-dot(flashDelta, flashDelta) * 16.0);
  color += uFlashColor * flashGlow * uFlash * 0.5;
  color += uFlashColor * uFlash * 0.004;

  color = aces(color * uExposure);
  color = pow(max(color, vec3(0.0)), vec3(1.0 / 2.2));

  float vignette = smoothstep(0.98, 0.26, length((uv - 0.5) * vec2(0.92, 1.0)));
  color *= 0.72 + 0.28 * vignette;

  float grain = (hash(uv * uResolution + fract(uTime) * 91.7) - 0.5) * 0.018;
  color += grain;
  outColor = vec4(color, 1.0);
}
`;
