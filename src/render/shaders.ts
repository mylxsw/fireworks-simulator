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
uniform sampler2D uCity;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform vec2 uResolution;
uniform float uTime;
uniform float uExposure;

uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamForward;
uniform vec3 uEye;
uniform float uTanHalf;
uniform float uAspect;
uniform float uWaterY;
uniform float uHorizon;

uniform float uCityHeight;
uniform float uCityWidth;
uniform float uCityTiled;
uniform vec3 uTownLight;
uniform vec3 uSkyTop;
uniform vec3 uSkyHorizon;
uniform vec3 uHorizonGlow;

in vec2 vUv;
out vec4 outColor;

const int WATER_SAMPLES = 10;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

vec3 rayDir(vec2 uv) {
  float x = (2.0 * uv.x - 1.0) * uAspect * uTanHalf;
  float y = (2.0 * uv.y - 1.0) * uTanHalf;
  return normalize(uCamRight * x + uCamUp * y + uCamForward);
}

vec2 projectDir(vec3 d) {
  float xc = dot(d, uCamRight);
  float yc = dot(d, uCamUp);
  float zc = dot(d, uCamForward);
  if (zc <= 0.001) return vec2(-4.0);
  vec2 ndc = vec2(xc / (zc * uTanHalf * uAspect), yc / (zc * uTanHalf));
  return ndc * 0.5 + 0.5;
}

vec2 cityUv(vec2 q) {
  float xUnits = (q.x - 0.5) * uAspect;
  float px = xUnits / max(uCityWidth, 0.0001) + 0.5;
  float u;
  if (uCityTiled > 0.5) {
    u = 1.0 - abs(mod(px + 0.5, 2.0) - 1.0);
  } else {
    u = clamp(px, 0.0, 1.0);
  }
  float v = (q.y - uHorizon) / max(uCityHeight, 0.0001);
  return vec2(u, v);
}

vec4 citySample(vec2 q, bool soft) {
  vec2 cq = cityUv(q);
  if (cq.y <= 0.0 || cq.y >= 1.0) return vec4(0.0);
  if (uCityTiled < 0.5 && (q.x < -0.01 || q.x > 1.01)) return vec4(0.0);
  float lod = soft ? 2.2 : 0.0;
  vec4 respTex = textureLod(uCity, vec2(cq.x, 0.5 + cq.y * 0.5), lod);
  vec4 lampTex = textureLod(uCity, vec2(cq.x, cq.y * 0.5), lod);
  float alpha = respTex.a * smoothstep(0.0, 0.004, cq.y) * (1.0 - smoothstep(0.985, 1.0, cq.y));
  if (alpha <= 0.002) return vec4(0.0);

  vec3 resp = pow(max(respTex.rgb, 0.0), vec3(2.2));
  vec3 lamps = pow(max(lampTex.rgb, 0.0), vec3(2.2));
  float twinkle = 0.88 + 0.12 * sin(uTime * 1.25 + cq.x * 53.0) * sin(uTime * 0.43 + cq.x * 19.0 + 1.6);
  vec3 ambient = vec3(0.04, 0.05, 0.075);
  vec3 lit = resp * (ambient + uTownLight);
  vec3 emit = lamps * vec3(1.05, 1.0, 0.93) * twinkle;
  vec3 col = lit + emit;
  float haze = exp(-cq.y * 3.2);
  col += uHorizonGlow * haze * 0.055;
  return vec4(col, alpha);
}

vec3 skyColor(vec2 q, vec3 dir, bool soft) {
  float elev = max(dir.y, 0.0);
  vec3 sky = mix(uSkyHorizon, uSkyTop, smoothstep(0.0, 0.55, elev));
  float glowGain = soft ? 0.42 : 1.0;
  sky += uHorizonGlow * (exp(-elev * 13.0) * 0.42 + exp(-elev * 3.2) * 0.13) * glowGain;

  if (!soft) {
    float cloud = valueNoise(vec2(q.x * uAspect * 2.7 + uTime * 0.004, q.y * 5.2));
    cloud += 0.5 * valueNoise(vec2(q.x * uAspect * 6.1 - uTime * 0.003, q.y * 11.0 + 3.7));
    float cloudMask = smoothstep(0.52, 0.98, cloud * 0.7) * smoothstep(0.015, 0.16, elev);
    sky += uHorizonGlow * cloudMask * 0.028;
  }

  // Sparse twinkling stars, fading into haze near the horizon.
  vec2 starGrid = q * vec2(370.0, 690.0);
  vec2 starCell = floor(starGrid);
  vec2 starLocal = fract(starGrid) - 0.5;
  float starHash = hash12(starCell);
  float starMask = step(0.992, starHash)
    * smoothstep(0.17, 0.0, length(starLocal))
    * smoothstep(0.03, 0.2, elev)
    * smoothstep(0.015, 0.12, elev);
  float starTwinkle = 0.4 + 0.6 * sin(uTime * (0.8 + fract(starHash * 7.3) * 2.1) + starHash * 71.0);
  vec3 starTint = mix(vec3(0.72, 0.84, 1.0), vec3(1.0, 0.92, 0.8), fract(starHash * 13.7));
  sky += starTint * starMask * max(0.0, starTwinkle) * (soft ? 0.1 : 0.42);

  vec4 city = citySample(q, soft);
  vec3 col = mix(sky, city.rgb, city.a);

  if (q.x >= 0.0 && q.x <= 1.0 && q.y >= 0.0 && q.y <= 1.0) {
    vec3 scene = texture(uScene, q).rgb;
    vec3 bloom = texture(uBloom, q).rgb;
    if (soft) {
      col += scene * 0.42 + bloom * 0.78;
    } else {
      col += scene + bloom * 0.5;
    }
  }
  return col;
}

vec3 waveNormal(vec2 p, float t, float dist) {
  vec2 g = vec2(0.0);
  vec2 d1 = normalize(vec2(0.86, 0.24));
  g += d1 * (0.0175 * cos(dot(d1, p) * 0.62 + t * 0.55));
  vec2 d2 = normalize(vec2(-0.32, 0.95));
  g += d2 * (0.0145 * cos(dot(d2, p) * 1.18 + t * 0.86 + 1.7));
  float fadeMid = exp(-dist * 0.01);
  vec2 d3 = normalize(vec2(0.68, -0.73));
  g += d3 * (0.012 * fadeMid * cos(dot(d3, p) * 2.65 + t * 1.32 + 4.1));
  vec2 d4 = normalize(vec2(-0.78, -0.56));
  g += d4 * (0.009 * fadeMid * cos(dot(d4, p) * 6.1 + t * 2.05 + 2.3));
  float fadeFine = exp(-dist * 0.038);
  vec2 d5 = normalize(vec2(0.2, 0.98));
  g += d5 * (0.0065 * fadeFine * cos(dot(d5, p) * 12.4 + t * 2.9 + 0.7));
  vec2 d6 = normalize(vec2(-0.92, 0.4));
  g += d6 * (0.0045 * fadeFine * cos(dot(d6, p) * 21.0 + t * 3.6 + 3.1));
  return normalize(vec3(-g.x, 1.0, -g.y));
}

vec3 shadeWater(vec2 uv, vec3 viewDir, vec2 footprint) {
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int i = 0; i < WATER_SAMPLES; i += 1) {
    float fi = float(i);
    float h1 = hash12(gl_FragCoord.xy + vec2(fi * 19.19, fi * 7.73));
    float h2 = hash12(gl_FragCoord.yx + vec2(fi * 5.31, fi * 23.17));
    vec2 jitter = (vec2(h1, h2) - 0.5) * footprint * 2.1;
    vec2 suv = uv + jitter;
    vec3 rd = rayDir(suv);
    if (rd.y >= -0.0008) continue;
    float t = (uWaterY - uEye.y) / rd.y;
    if (t <= 0.0 || t > 3000.0) continue;
    vec3 p = uEye + rd * t;
    vec3 n = waveNormal(p.xz, uTime, t);
    vec3 r = reflect(rd, n);
    if (r.y <= 0.0004) continue;
    vec2 q = projectDir(r);
    if (q.y < uHorizon - 0.003) continue;
    if (!(q.y <= 1.02)) continue;
    q.x = clamp(q.x, 0.0, 1.0);
    q.y = min(q.y, 1.0);
    float cosv = clamp(dot(-rd, n), 0.0, 1.0);
    float fresnel = 0.02 + 0.98 * pow(1.0 - cosv, 5.0);
    vec3 env = skyColor(q, r, true);
    sum += env * fresnel;
    total += 1.0;
  }

  vec3 color;
  if (total > 0.0) {
    color = sum / total;
  } else {
    vec3 r = reflect(viewDir, vec3(0.0, 1.0, 0.0));
    color = skyColor(vec2(uv.x, uHorizon + 0.0005), r, true)
      * (0.02 + 0.98 * pow(1.0 - clamp(-viewDir.y, 0.0, 1.0), 5.0));
  }
  float attenuation = 0.3 + 0.7 * exp(viewDir.y / 0.062);
  color *= attenuation;
  color += vec3(0.0012, 0.002, 0.0035);
  return color;
}

void main() {
  vec2 uv = vUv;
  vec2 footprint = vec2(fwidth(uv.x), fwidth(uv.y));
  vec3 dir = rayDir(uv);

  float aa = max(footprint.y * 1.5, 0.0004);
  vec3 color;
  if (uv.y > uHorizon + aa) {
    color = skyColor(uv, dir, false);
  } else if (uv.y < uHorizon - aa) {
    color = shadeWater(uv, dir, footprint);
  } else {
    float k = smoothstep(uHorizon - aa, uHorizon + aa, uv.y);
    vec3 sky = skyColor(uv, dir, false);
    vec3 water = shadeWater(uv, dir, footprint);
    color = mix(water, sky, k);
  }

  color = 1.0 - exp(-max(color, vec3(0.0)) * uExposure);
  color = pow(max(color, vec3(0.0)), vec3(1.0 / 2.2));

  float vignette = smoothstep(1.05, 0.28, length((uv - 0.5) * vec2(0.94, 1.0)));
  color *= 0.8 + 0.2 * vignette;

  float grain = (hash12(uv * uResolution + fract(uTime) * 91.7) - 0.5) * 0.014;
  color += grain;
  outColor = vec4(color, 1.0);
}
`;
