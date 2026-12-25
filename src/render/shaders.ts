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
layout(location = 7) in float aSeed;
layout(location = 8) in float aStreak;
layout(location = 9) in vec2 aBend;

uniform mat4 uViewProj;
uniform vec2 uResolution;
uniform float uFocal;

out vec2 vUv;
out vec3 vColor;
out float vIntensity;
out float vSeed;
out float vAge;
out float vHead;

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

  float depth = max(c1.w, 0.1);
  float widthPx = clamp(aSize * uFocal / depth, 1.32, 6.0);
  float seed = aSeed;
  // Burning stars keep a compact body; radiant shells can ask for a long spoke.
  float maxStreak = aStreak > 0.0 ? aStreak : (3.2 + seed * 3.5);
  float streakPx = clamp(lenPx, widthPx * 0.52, widthPx * maxStreak);
  float capPx = widthPx * 0.52;
  float t = aCorner.y * 0.5 + 0.5;
  float headT = streakPx / max(0.001, streakPx + capPx);

  // The tail bends back along the drag-and-gravity arc instead of a straight tangent.
  float tailFrac = clamp(streakPx / max(lenPx, 0.001), 0.0, 1.0);
  vec2 bendPx = aBend * (uFocal / depth);
  float q = clamp(1.0 - t / max(headT, 0.001), 0.0, 1.0) * tailFrac;
  float capT = max(0.0, (streakPx + capPx) * t - streakPx);
  vec2 center = headPx - delta * (2.0 * q - q * q) + bendPx * q * q + dir * capT;
  vec2 tangent = delta * (2.0 * (1.0 - q)) - 2.0 * bendPx * q;
  float tangentLen = length(tangent);
  vec2 tangentN = tangentLen > 0.001 ? tangent / tangentLen : dir;
  vec2 curveNormal = vec2(-tangentN.y, tangentN.x);

  vec2 posPx = center + curveNormal * (aCorner.x * widthPx * 0.55);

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
  float radial = length(vec2(across * 0.95, dAlong / max(0.1, 1.0 - vHead)));
  float core = exp(-radial * radial * 7.5);
  float tailT = clamp((vHead - along) / max(vHead, 0.001), 0.0, 1.0);
  float tail = smoothstep(0.36, 0.75, vHead) * exp(-across * across * 10.0)
    * pow(1.0 - tailT, 1.65) * (0.42 + 0.42 * vSeed);
  float edge = 1.0 - smoothstep(0.66, 1.0, abs(across));
  float flicker = 0.76 + 0.24 * sin(uTime * (10.0 + vSeed * 18.0) + vSeed * 61.0);
  float sputter = pow(max(0.0, sin(uTime * (7.0 + vSeed * 11.0) + vSeed * 31.0)), 30.0);
  float burn = 0.67 + 0.33 * sin(uTime * (0.8 + vSeed * 2.2) + vSeed * 53.0);
  float energy = (core * 1.05 + tail) * edge * flicker * burn;
  energy += sputter * core * 0.5;
  float heat = exp(-vAge * 45.0);
  vec3 hot = vec3(1.0, 0.96, 0.88);
  float silver = smoothstep(0.90, 0.96, min(vColor.g, vColor.b));
  vec3 ember = mix(vColor, vec3(1.0, 0.32, 0.065), (1.0 - silver) * 0.52 * smoothstep(0.66, 1.0, vAge));
  vec3 color = mix(ember, hot, clamp(heat * 0.85 + core * 0.3 + sputter * 0.45, 0.0, 0.92))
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
layout(location = 7) in float aSeed;

uniform mat4 uViewProj;
uniform vec2 uResolution;
uniform float uFocal;
uniform float uTime;

out vec2 vUv;
out vec3 vColor;
out float vIntensity;
out float vSeed;
out float vAge;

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
  float widthPx = clamp(aSize * uFocal / depth, 1.32, 6.0);
  float seed = aSeed;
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
  float flicker = 0.76 + 0.24 * sin(uTime * (10.0 + vSeed * 18.0) + vSeed * 61.0);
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
layout(location = 7) in vec3 aEvolution;

uniform mat4 uViewProj;
uniform vec2 uResolution;
uniform float uFocal;

out vec2 vUv;
out float vLayer;
out float vOpacity;
out vec3 vColor;
flat out vec3 vEvolution;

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
  vEvolution = aEvolution;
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
flat in vec3 vEvolution;
out vec4 outColor;

float smokeHash(vec2 cell) {
  vec3 p = fract(vec3(cell.xyx) * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float smokeNoise(vec2 uv) {
  vec2 cell = floor(uv);
  vec2 f = fract(uv);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(smokeHash(cell), smokeHash(cell + vec2(1.0, 0.0)), f.x),
    mix(smokeHash(cell + vec2(0.0, 1.0)), smokeHash(cell + 1.0), f.x), f.y
  );
}

void main() {
  float age = vEvolution.x;
  float loosen = smoothstep(0.18, 2.6, age);
  vec2 seed = vEvolution.z * vec2(2.3, 4.1);
  vec2 flow = vUv * 3.7 + seed - age * vec2(0.29, 0.17);
  vec2 curl = vec2(smokeNoise(flow), smokeNoise(flow + 13.4)) - 0.5;
  vec2 uv = vUv + loosen * (curl * 0.39 + vec2((vUv.y - 0.5) * 0.17, 0.0));
  float density = pow(texture(uSmoke, vec3(uv, vLayer)).a, 0.84);

  // Moving air thins the edges and cuts through less dense parts of the plume first.
  float air = smokeNoise(vUv * 7.1 + seed * 0.72 - age * vec2(0.51, 0.34));
  float breakup = smoothstep(0.31, 0.94, vEvolution.y);
  float diluted = max(0.0, density - breakup * mix(0.12, 0.65, air));
  float edge = 1.0 - smoothstep(0.35, 0.5, length(vUv - 0.5));
  float alpha = diluted * vOpacity * edge;
  outColor = vec4(vColor * alpha, alpha);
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
uniform float uLamps;
uniform float uRoughness;
uniform float uCurrent;
uniform bool uBeach;
uniform bool uIdle;
uniform vec2 uLightPos[6];
uniform vec3 uLightRGB[6];
uniform vec3 uSkyTop;
uniform vec3 uSkyHorizon;
uniform vec3 uWaterHorizon;
uniform vec3 uWaterNear;
uniform vec3 uHorizonGlow;
uniform float uSkyGain;
uniform float uSkyBrightness;
uniform vec4 uSkyTint;
uniform float uSkyGlowBrightness;
uniform vec4 uSkyGlowTint;
uniform bool uBlueNight;

in vec2 vUv;
out vec4 outColor;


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
  float u = clamp(px, 0.0, 1.0);
  float v = (q.y - uHorizon) / max(uCityHeight, 0.0001);
  return vec2(u, v);
}

// Windows emit light; walls, roofs and the layer of air in front of them
// reflect the burst. Keep these separate so warm lamps survive a blue flash.
vec3 bankLight(vec2 q) {
  vec3 light = vec3(0.0);
  if (!uIdle) {
    for (int i = 0; i < 6; ++i) {
      vec2 offset = (q - uLightPos[i]) * vec2(uAspect, 0.43);
      light += uLightRGB[i] / (1.0 + 22.0 * dot(offset, offset));
    }
  }
  return light;
}

// Bright windows and decorative lighting already dominate the exposure.
// Only unlit surfaces can pick up a faint tint from the distant burst.
float facadeBounce(vec3 lamps) {
  float peak = max(lamps.r, max(lamps.g, lamps.b));
  return 0.055 * (1.0 - smoothstep(0.035, 0.24, peak));
}

vec4 citySample(vec2 q, vec3 sky) {
  vec2 cq = cityUv(q);
  if (cq.y <= 0.0 || cq.y >= 1.0) return vec4(0.0);
  vec2 texel = vec2(1.0 / uCityWidth, 0.5 / uCityHeight) / uResolution.y;
  vec2 footprint = texel * vec2(textureSize(uCity, 0));
  float lod = max(0.0, log2(max(footprint.x, footprint.y)) - 0.48);
  vec2 windowUv = vec2(cq.x, cq.y * 0.5);
  vec2 wallUv = windowUv + vec2(0.0, 0.5);
  vec4 wall = textureLod(uCity, wallUv, lod);
  vec3 windows = textureLod(uCity, windowUv, lod).rgb;
  vec3 mist = textureLod(uCity, windowUv, min(lod + 3.0, 4.0)).rgb;
  float twinkle = 0.97 + 0.03 * sin(uTime * 1.25 + cq.x * 153.0) * sin(uTime * 0.43 + cq.y * 41.0);
  vec3 emit = (windows * windows * twinkle + mist * mist * 0.19) * uLamps;
  vec3 burst = bankLight(q);
  float material = dot(wall.rgb, vec3(0.26, 0.58, 0.16));
  // Existing city plates have black padding INSIDE the opaque silhouette.
  // Estimate its width from local coverage. Protect aerials and lit windows.
  // Use the nearest outside edge instead of blurring across narrow towers.
  vec2 rim = vec2(0.008 / uCityWidth, 0.004 / uCityHeight);
  float coverage = min(textureLod(uCity, wallUv + vec2(rim.x, 0), 3.6).a,
                       textureLod(uCity, wallUv - vec2(rim.x, 0), 3.6).a);
  coverage = min(coverage, textureLod(uCity, wallUv + vec2(0, rim.y), 3.6).a);
  float edge = (1.0 - smoothstep(0.02, 0.97, coverage)) * smoothstep(0.08, 0.26, cq.y);
  float detail = smoothstep(0.055, 0.34, length(windows));
  float alpha = wall.a * (1.0 - smoothstep(0.985, 1.0, cq.y));
  if (!uBeach) alpha *= 1.0 - edge * (1.0 - detail) * 0.95;

  vec3 ambient = uBeach ? vec3(0.00075, 0.0011, 0.002) * uSkyGain : uSkyHorizon * 1.35;
  vec3 response = pow(wall.rgb, vec3(2.2));
  // Keep the local contrast of the architecture without baking the orange
  // colour of street lighting into the reflected light.
  vec3 albedo = mix(response, vec3(material * material), 0.84);
  float bounce = uBeach ? 0.36 : facadeBounce(max(windows, mist * 0.65));
  float relief = 0.52 + 0.48 * cq.y + (uBeach ? 0.48 * detail : 0.0);
  float haze = uBeach ? 0.025 : 0.085 + 0.17 * cq.y + 0.23 * edge;
  vec3 facade = response * ambient + albedo * burst * relief * bounce;
  vec3 air = sky + burst * (uBeach ? 0.02 : 0.0);
  if (!uBeach) facade *= 0.58 + 0.42 * smoothstep(0.12, 0.34, length(windows));
  return vec4(mix(facade, air, haze) + emit, alpha);
}

vec3 tintSky(vec3 color, vec4 tint) {
  float luminance = dot(color, vec3(0.2126, 0.7152, 0.0722));
  return mix(color, luminance * tint.rgb, tint.a);
}

vec3 skyColor(vec2 q, vec3 dir) {
  float elev = max(dir.y, 0.0);
  vec3 sky = mix(uSkyHorizon, uSkyTop, smoothstep(0.0, 0.55, elev)) * uSkyGain;
  sky += uHorizonGlow * (exp(-elev * 13.0) * 0.42 + exp(-elev * 3.2) * 0.13) * uSkyGain;

  // Thin, wind-sheared clouds. Sample in view space so the same wisps
  // catch the light during the flash and remain faintly visible afterwards.
  vec2 p = vec2((q.x - 0.5) * uAspect, elev);
  p *= vec2(4.5, 10.0);
  p.x -= uTime * 0.012;
  p.y += 0.62 * valueNoise(p * 0.65) + p.x * 0.17;
  float cloud = valueNoise(p);
  cloud += 0.52 * valueNoise(p * 2.08 + 11.0);
  cloud += 0.26 * valueNoise(p * 4.2 + 5.3);
  cloud += 0.12 * valueNoise(p * 8.55 + uTime * 0.003);
  float cloudMask = smoothstep(0.77, 1.39, cloud) * smoothstep(0.01, 0.15, elev);
  sky += (uHorizonGlow * 0.082 + vec3(0.00088, 0.0011, 0.0014)) * cloudMask * uSkyGain;
  // Deepen the ambient sky before adding stars and firework light.
  sky *= (0.45 * uSkyBrightness) * (1.0 - 0.13 * smoothstep(0.07, 0.43, elev));
  sky = tintSky(sky, uSkyTint);

  // Sparse twinkling stars, fading into haze near the horizon.
  vec2 starGrid = q * vec2(uAspect, 1.0) * 315.0;
  vec2 starCell = floor(starGrid);
  vec2 starLocal = fract(starGrid) - 0.5;
  float starHash = hash12(starCell);
  float starMask = step(0.9985, starHash)
    * (1.0 - smoothstep(0.0, 0.24, length(starLocal)))
    * smoothstep(0.03, 0.2, elev)
    * smoothstep(0.015, 0.12, elev);
  float starTwinkle = 0.4 + 0.6 * sin(uTime * (0.8 + fract(starHash * 7.3) * 2.1) + starHash * 71.0);
  vec3 starTint = mix(vec3(0.72, 0.84, 1.0), vec3(1.0, 0.92, 0.8), fract(starHash * 13.7));
  sky += starTint * starMask * max(0.0, starTwinkle) * 0.016 * uSkyGain;

  vec4 city = citySample(q, sky);
  float skyVisibility = uBeach ? 1.0 : 1.0 - city.a;
  vec3 col = mix(sky, city.rgb, city.a);

  if (!uIdle) {
    vec3 glow = texture(uBloom, q).rgb * 0.18;
    for (int i = 0; i < 6; ++i) {
      vec2 diff = (q - uLightPos[i]) * vec2(uAspect, 1.0);
      float r2 = dot(diff, diff);
      glow += uLightRGB[i] * ((0.002 + 0.018 * cloudMask) * exp(-r2 * 16.0) + 0.005 * exp(-r2 * 165.0));
      if (i == 5) {
        float halo = uBlueNight ? 0.11 * exp(-r2 * 75.0) + 0.14 * exp(-r2 * 710.0)
                               : 0.32 * exp(-r2 * 1300.0);
        glow += uLightRGB[i] * halo;
      }
    }
    col += skyVisibility * uSkyGlowBrightness * tintSky(glow, uSkyGlowTint);
    col += texture(uScene, q).rgb * (1.0 - city.a);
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

// Wave slopes distort the mirror image. Tiny highlights below the pixel scale
// are integrated separately so high bursts still glint in shallow viewing angles.
vec3 shadeWater(vec2 uv, vec3 ray) {
  float depth = clamp((uHorizon - uv.y) / uHorizon, 0.0, 1.0);
  float d = 0.31 + depth;
  float x = (uv.x - 0.5) * uAspect;
  vec2 p = vec2(x * 36.0 / d, 94.0 * log(d));
  float time = uTime * uCurrent;
  // Wind moves several neighbouring crests together.
  float gust = valueNoise(vec2(x * 6.0 + time * 0.14, depth * 5.0 - time * 0.21));
  p.y += gust * 3.3 + sin(p.x * 0.2 + time * 0.44);
  float swell = valueNoise(p * vec2(0.25, 0.32) + vec2(time * 0.36, time * 0.67));
  float ripple = valueNoise(p + vec2(-time * 0.64, time * 1.55) + swell * 2.7);
  float chop = valueNoise(p * vec2(2.8, 2.3) + vec2(time * 1.4, time * 2.3) + ripple);
  float resolved = smoothstep(0.0, 0.44, depth);
  float slope = (ripple - 0.5) + (chop - 0.5) * 0.49 * resolved + (swell - 0.5) * 0.6;
  // Filter subpixel wavelets at the far bank instead of letting them sparkle
  // independently on every frame at stream resolution.
  float glint = mix(0.23 + 0.23 * (swell - 0.5), smoothstep(0.16, 0.68, slope), 0.3 + 0.7 * resolved);
  // Break long reflections into short ridges. Filter distant crests when
  // their separation falls below two output pixels.
  vec2 fine = p * vec2(3.6, 2.65) + vec2(time * 1.3, time * 2.65);
  float crest = valueNoise(fine + vec2(swell, ripple * 1.25));
  float detail = 1.0 - smoothstep(0.58, 1.5, 249.1 / (d * uHorizon * uResolution.y));
  float facets = smoothstep(0.46, 0.86, crest + slope * 0.42);
  float sparkle = mix(glint * glint, facets * (0.16 + glint * 1.55), detail);
  glint = mix(glint, 0.55 * glint + 0.45 * facets, detail);
  float dist = (uWaterY - uEye.y) / min(-0.001, ray.y);
  vec3 normal = mix(vec3(0, 1, 0), waveNormal((uEye + ray * dist).xz, time, dist), resolved);
  normal.x += (ripple - 0.5) * 0.074 * uRoughness * resolved;
  normal.z += slope * 0.095 * uRoughness * (0.08 + resolved);
  vec3 reflected = reflect(ray, normalize(normal));
  vec2 q = projectDir(reflected);
  float jitter = ((swell - 0.5) * 0.039 + (ripple - 0.5) * 0.056 + (chop - 0.5) * 0.016 * resolved) * uRoughness;
  vec3 water = mix(uWaterHorizon, uWaterNear, depth) * (0.22 + ripple * 0.21);

  // Use the projected skyline for tall towers. Small lamps leave longer
  // interrupted columns as the view approaches grazing incidence.
  float shoreX = uv.x + jitter * (0.12 + depth) / uAspect;
  float coast = cityUv(vec2(shoreX, uHorizon)).x;
  float row = uBeach ? 0.032 : 0.018 + 0.033 * abs(slope);
  vec3 lamps = textureLod(uCity, vec2(coast, row), 2.65).rgb;
  float projected = mix(depth * uHorizon, q.y - uHorizon, 0.32 + 0.68 * resolved);
  float h = clamp(projected / uCityHeight, 0.012, 0.98);
  vec2 mirror = vec2(mix(coast, cityUv(q).x, 0.42), h * 0.5);
  vec3 reflectedCity = textureLod(uCity, mirror, 1.95 + depth * 1.1).rgb;
  vec3 lit = reflectedCity * reflectedCity * (0.23 + glint);
  // The window strip stays visible farther down the water than the facade.
  vec3 column = textureLod(uCity, vec2(coast, 0.10 + 0.18 * ripple), 3.1).rgb;
  lit += column * column * (0.15 + 0.63 * glint);
  lit += lamps * lamps * (0.024 + glint * glint * (uBeach ? 2.5 : 0.72));
  water += lit * uLamps * exp(-depth * 1.95);
  if (!uIdle) {
    vec4 wall = textureLod(uCity, mirror + vec2(0, 0.5), 2.5);
    float reflectance = dot(wall.rgb, vec3(0.26, 0.58, 0.16));
    // Attenuate the reflected facade only. Direct glints on water stay bright.
    if (!uBeach) reflectance *= facadeBounce(reflectedCity) / 0.48;
    water += bankLight(vec2(shoreX, uHorizon + h * uCityHeight))
      * wall.a * reflectance * (0.018 + glint * 0.07) * exp(-depth * 2.7);
    if (q.y > uHorizon && q.y < 1.0 && q.x > 0.0 && q.x < 1.0) {
      water += (texture(uScene, q).rgb * 0.16 + texture(uBloom, q).rgb * 0.32)
        * (0.12 + glint) * exp(-depth * 1.8);
    }
    for (int i = 0; i < 6; ++i) {
      float height = max(uLightPos[i].y - uHorizon, 0.0);
      float dx = (uv.x - uLightPos[i].x) * uAspect + jitter;
      float width = 0.019 + height * 0.095 + depth * 0.062;
      float band = exp(-dx * dx / (width * width));
      band *= 0.48 + 1.08 * gust;
      water += uLightRGB[i] * band * (uBlueNight ? 0.011 + sparkle * 0.92 : 0.005 + sparkle * 0.73)
        * (0.5 + swell) * exp(-depth * 1.25);
    }
  }
  if (!uBeach) return water;
  // A narrow, irregular line of wash on the near beach.
  float edge = depth - 0.86 + 0.012 * sin(17.0*x + time) + 0.013 * swell + 0.009 * chop;
  float backwash = sin(x * 33.0 + 2.3 * time + swell * 4.0) * 0.005;
  edge += backwash + 0.015 * sin(time * 1.4 + x * 5.0);
  vec3 foam = (vec3(0.003, 0.004, 0.007) + water * 0.9) * (0.2 + ripple);
  vec3 wash = mix(water, water * 0.055, smoothstep(-0.025, 0.0, edge))
    + foam * exp(-abs(edge) * 125.0);
  // Stationary rocky edges in front of the moving swash.
  float rocks = valueNoise(vec2(x * 57.0, 12.0)) * 0.055
              + valueNoise(vec2(x * 193.0, 4.0)) * 0.018;
  float shore = 1.05 - 0.2 * smoothstep(0.11, 0.36, abs(x + 0.035)) - rocks;
  return wash * (1.0 - 0.96 * smoothstep(shore - 0.003, shore, depth));
}

void main() {
  vec2 uv = vUv;
  vec2 footprint = vec2(fwidth(uv.x), fwidth(uv.y));
  vec3 dir = rayDir(uv);

  float aa = max(footprint.y * 1.5, 0.0004);
  vec3 color;
  if (uv.y > uHorizon + aa) {
    color = skyColor(uv, dir);
  } else if (uv.y < uHorizon - aa) {
    color = shadeWater(uv, dir);
  } else {
    float k = smoothstep(uHorizon - aa, uHorizon + aa, uv.y);
    vec3 sky = skyColor(uv, dir);
    vec3 water = shadeWater(uv, dir);
    color = mix(water, sky, k);
  }

  color = 1.0 - exp(-max(color, vec3(0.0)) * uExposure);
  color = pow(max(color, vec3(0.0)), vec3(1.0 / 2.2));

  float vignette = 1.0 - smoothstep(0.28, 1.05, length((uv - 0.5) * vec2(0.94, 1.0)));
  color *= 0.8 + 0.2 * vignette;

  float grain = (hash12(uv * uResolution + fract(uTime) * 91.7) - 0.5) * 0.005;
  color += grain;
  outColor = vec4(color, 1.0);
}
`;
