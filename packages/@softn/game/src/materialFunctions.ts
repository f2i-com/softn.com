// Build only expressions selected by the SDK's closed set of operations.
export function vectorMath(op: string, a: string, b: string, c: string, k: string) {
  const safe = (x: string) => `mix(${x}, vec3(1.0), equal(${x}, vec3(0.0)))`;
  switch (op) {
    case 'Add': return `${a} + ${b}`;
    case 'Subtract': return `${a} - ${b}`;
    case 'Multiply': return `${a} * ${b}`;
    case 'Divide': return `mix(${a} / ${safe(b)}, vec3(0.0), equal(${b}, vec3(0.0)))`;
    case 'Cross product': return `cross(${a}, ${b})`;
    case 'Dot product': return `vec3(dot(${a}, ${b}))`;
    case 'Distance': return `vec3(distance(${a}, ${b}))`;
    case 'Length': return `vec3(length(${a}))`;
    case 'Normalize': return `${a} / max(length(${a}), 1e-8)`;
    case 'Scale': return `${a} * ${k}`;
    case 'Project': return `${b} * (dot(${a}, ${b}) / max(dot(${b}, ${b}), 1e-8))`;
    case 'Reflect': return `reflect(${a}, normalize(${b}))`;
    case 'Refract': return `refract(${a}, normalize(${b}), ${k})`;
    case 'Face forward': return `faceforward(${a}, ${b}, ${c})`;
    case 'Multiply add': return `${a} * ${b} + ${c}`;
    case 'Snap': return `floor(${a} / ${safe(b)}) * ${b}`;
    case 'Modulo': return `mod(${a}, ${safe(b)})`;
    case 'Wrap': return `mod(${a} - ${c}, ${safe('(' + b + ' - ' + c + ')')}) + ${c}`;
    case 'Power': return `pow(max(${a}, vec3(0.0)), ${b})`;
    case 'Minimum': return `min(${a}, ${b})`;
    case 'Maximum': return `max(${a}, ${b})`;
    case 'Floor': return `floor(${a})`;
    case 'Ceil': return `ceil(${a})`;
    case 'Fraction': return `fract(${a})`;
    case 'Absolute': return `abs(${a})`;
    case 'Sign': return `sign(${a})`;
    case 'Sine': return `sin(${a})`;
    case 'Cosine': return `cos(${a})`;
    case 'Tangent': return `tan(${a})`;
    default: throw new Error('Unknown vector operation.');
  }
}

export function blendColor(op: string, a: string, b: string) {
  switch (op) {
    case 'Mix': return b;
    case 'Screen': return `1.0 - (1.0 - ${a}) * (1.0 - ${b})`;
    case 'Difference': return `abs(${a} - ${b})`;
    case 'Darken': return `min(${a}, ${b})`;
    case 'Lighten': return `max(${a}, ${b})`;
    case 'Linear light': return `${a} + 2.0 * ${b} - 1.0`;
    case 'Soft light': return `${a} + (2.0 * ${b} - 1.0) * ${a} * (1.0 - ${a})`;
    case 'Overlay': return `mix(2.0 * ${a} * ${b}, 1.0 - 2.0 * (1.0 - ${a}) * (1.0 - ${b}), step(vec3(0.5), ${a}))`;
    default: return vectorMath(op, a, b, '', '');
  }
}

// Normal inputs and outputs use view space. Derivatives avoid a tangent attribute
// requirement on editable meshes, including meshes edited after import.
export const materialFunctions = {
  // View-space highlights from the preview key and a soft sky/ground split.
  glossy: `vec3 studioGloss(vec3 color, vec3 n, float roughness) {
  vec3 r = reflect(-normalize(eye), normalize(n));
  float rough = clamp(roughness, 0.0, 1.0);
  if (softnSkyStrength>0.) return color * studioSky(r,rough);
  float horizon = smoothstep(-0.1 - rough, 0.1 + rough, r.y);
  vec3 light = normalize(vec3(-0.4, 0.8, 0.55));
  float shine = pow(max(dot(r, light), 0.0), mix(160.0, 2.0, sqrt(rough)));
  vec3 sky = mix(vec3(0.22,0.21,0.27), vec3(0.78,0.89,1.0), horizon);
  return color * (sky + shine * (1.7 - rough));
}`,
  // Exact unpolarized dielectric Fresnel. Expose this independently of the
  // captured scene so previewing or reusing Reflectance only costs math.
  dielectric: `flat in vec3 studioProjection;
vec3 studioIncident() {
  return studioProjection.z > 0.5 ? vec3(0.0, 0.0, -1.0) : -normalize(eye);
}
float studioReflectance(vec3 normalDir, float indexRatio, float strength) {
  float ior = max(indexRatio, 0.001);
  if (abs(ior - 1.0) < 1e-6) return 0.0;
  float ci = clamp(abs(dot(normalize(normalDir), studioIncident())), 0.0, 1.0);
  float sin2 = (1.0 - ci * ci) / (ior * ior);
  if (sin2 >= 1.0) return 1.0;
  float ct = sqrt(1.0 - sin2);
  float s = (ci - ior * ct) / max(ci + ior * ct, 1e-6);
  float p = (ior * ci - ct) / max(ior * ci + ct, 1e-6);
  return 0.5 * (s * s + p * p) * clamp(strength, 0.0, 1.0);
}`,
  // A finite slab with a parallel exit face. Project its exit in camera
  // space, then sample the opaque scene at the displaced screen coordinate.
  glass: `uniform sampler2D softnSceneColor;
uniform vec2 softnViewport;
uniform float softnSceneReady;
vec4 studioGlass(vec3 tint, vec3 normalDir, float indexRatio, float thickness, float roughness, float reflectance) {
  vec3 incident = studioIncident();
  vec3 n = normalize(normalDir);
  if (dot(incident, n) > 0.0) n = -n;
  vec3 ray = refract(incident, n, 1.0 / max(indexRatio, 0.001));
  float rough = clamp(roughness, 0.0, 1.0);
  vec3 reflection = studioGloss(vec3(1.0), n, rough);
  if (dot(ray, ray) < 1e-8) return vec4(reflection, 1.0);
  float pathLength = max(0.0, thickness) / max(0.001, -dot(ray, n));
  // Beer-Lambert transmission from the user-specified unit-distance tint.
  vec3 transmittance = exp(log(clamp(tint, vec3(1e-6), vec3(1.0))) * pathLength);
  if (softnSceneReady < 0.5 || min(softnViewport.x, softnViewport.y) <= 0.0) {
    float opacity = 1.0 - 0.85 * dot(transmittance, vec3(0.33333333)) * (1.0 - rough);
    return vec4(mix(transmittance, reflection, reflectance), mix(opacity, 1.0, reflectance));
  }
  vec2 uv = gl_FragCoord.xy / softnViewport;
  vec3 exitPoint = -eye + ray * pathLength;
  float startDepth = studioProjection.z > 0.5 ? 1.0 : max(eye.z, 1e-5);
  float exitDepth = studioProjection.z > 0.5 ? 1.0 : max(-exitPoint.z, 1e-5);
  vec2 offset = studioProjection.xy * (exitPoint.xy / exitDepth + eye.xy / startDepth);
  // Reduce the bend near viewport boundaries instead of sampling past the image.
  vec2 room = mix(uv, 1.0 - uv, step(vec2(0.0), offset));
  vec2 limit = room / max(abs(offset), vec2(1e-6));
  vec2 sampleUV = uv + offset * min(1.0, 0.98 * min(limit.x, limit.y));
  // Project the rough transmission cone onto the capture's actual mip chain.
  vec2 resolution = vec2(textureSize(softnSceneColor, 0));
  float radius = 0.35 * rough * rough * pathLength * abs(studioProjection.y) * resolution.y / exitDepth;
  float lod = log2(max(1.0, radius));
  vec3 background = textureLod(softnSceneColor, sampleUV, lod).rgb;
  return vec4(mix(background * transmittance, reflection, reflectance), 1.0);
}`,
  toon: `vec3 studioToon(vec3 color, vec3 n, float size, float feather, bool glossy) {
  vec3 light = normalize(vec3(-0.4, 0.8, 0.55));
  vec3 dir = glossy ? reflect(-normalize(eye), normalize(n)) : normalize(n);
  float angle = acos(clamp(dot(light, dir), -1.0, 1.0)) * 0.63661977;
  float edge = max(fwidth(angle), clamp(feather, 0.0001, 1.0));
  return color * mix(1.0, glossy ? 0.035 : 0.27, smoothstep(size, size + edge, angle));
}`,
  velvet: `vec3 studioVelvet(vec3 color, vec3 n, float roughness) {
  float grazing = 1.0 - clamp(abs(dot(normalize(n), normalize(eye))), 0.0, 1.0);
  float rim = pow(grazing, mix(6.0, 0.6, clamp(roughness, 0.0, 1.0)));
  float light = 0.3 + 0.7 * max(dot(n, normalize(vec3(-0.4, 0.8, 0.55))), 0.0);
  return color * light + mix(color, vec3(1.0), 0.23) * rim;
}`,
  rotate: `vec3 studioRotate(vec3 p, vec3 axis, float angle) {
  float len = length(axis);
  if (len < 1e-8) return p;
  vec3 n = axis / len;
  return p * cos(angle) + cross(n, p) * sin(angle) + n * dot(n, p) * (1.0 - cos(angle));
}`,
  brick: `vec4 studioBrick(vec2 p, vec2 size, vec3 first, vec3 second, vec3 mortar,
                 float width, float feather, float bias, vec2 offset, vec2 squash) {
  size = max(abs(size), vec2(0.0001));
  float row = floor(p.y / size.y);
  if (squash.y >= 1.0 && mod(row, max(floor(squash.y), 1.0)) == 0.0) size.x *= max(0.0001, squash.x);
  if (offset.y >= 1.0 && mod(row, max(floor(offset.y), 1.0)) == 0.0) p.x += offset.x * size.x;
  vec2 cell = floor(p / size);
  vec2 edge = size * (0.5 - abs(fract(p / size) - 0.5));
  float d = min(edge.x, edge.y);
  float aa = max(0.00001, 0.5 * fwidth(d));
  float grout = width <= 0.0 ? 0.0 : 1.0 - smoothstep(width * (1.0 - clamp(feather, 0.0, 1.0)) - aa, width + aa, d);
  vec3 tile = mix(first, second, clamp(bias + hashCell(vec3(cell, 0.0)), 0.0, 1.0));
  return vec4(mix(tile, mortar, grout), grout);
}`,
  detail: `float studioDetail(vec3 p, float detail, float roughness) {
  float weight = 1.0, sum = 0.0, total = 0.0;
  for (int i = 0; i < 8; i++) {
    float w = weight * clamp(1.0 + detail - float(i), 0.0, 1.0);
    if (w <= 0.0) break;
    sum += w * valueNoise(p);
    total += w;
    weight *= clamp(roughness, 0.0, 1.0);
    p *= 2.0;
  }
  return 2.0 * sum / max(0.00001, total) - 1.0;
}`,
  ramp: `vec4 studioSpline(vec4 a, vec4 b, vec4 c, vec4 d, float x, bool cardinal) {
  float y = 1.0 - x;
  float x2 = x * x, x3 = x2 * x;
  if (cardinal) {
    vec4 m = 0.71 * (c - a), n = 0.71 * (d - b);
    return clamp(b + m * x + (3.0 * (c - b) - 2.0 * m - n) * x2 + (2.0 * (b - c) + m + n) * x3, 0.0, 1.0);
  }
  return (a * (y*y*y) + b * (4.0 - 6.0*x2 + 3.0*x3) + c * (1.0 + 3.0*x + 3.0*x2 - 3.0*x3) + d * x3) / 6.0;
}`,
  bump: `vec3 studioBump(vec3 n, float h, float strength) {
  vec3 dx = dFdx(-eye), dy = dFdy(-eye);
  vec3 x = cross(dy, n), y = cross(n, dx);
  float det = dot(dx, x);
  vec3 gradient = sign(det) * (x * dFdx(h) + y * dFdy(h));
  return normalize(max(1e-12, abs(det)) * n - gradient * strength);
}`,
  normal: `vec3 studioNormal(vec3 tex, float strength) {
  vec3 n = normalize(surfaceNormal);
  vec3 dx = dFdx(-eye), dy = dFdy(-eye);
  vec2 du = dFdx(texCoord), dv = dFdy(texCoord);
  vec3 x = cross(dy, n), y = cross(n, dx);
  vec3 t = x * du.x + y * dv.x;
  vec3 b = x * du.y + y * dv.y;
  float scale = inversesqrt(max(max(dot(t,t),dot(b,b)), 1e-12));
  vec3 mapped = mat3(t * scale, b * scale, n) * (tex * 2.0 - 1.0);
  return normalize(mix(n, mapped, max(strength, 0.0)));
}`,
  fresnel: `float studioFresnel(vec3 n, float ior) {
  float r = (ior - 1.0) / (ior + 1.0);
  return mix(r * r, 1.0, pow(1.0 - clamp(abs(dot(n, normalize(eye))), 0.0, 1.0), 5.0));
}`,
  hsv: `vec3 studioHSV(vec3 color, float hue, float saturation, float value) {
  float hi = max(color.r, max(color.g, color.b)), lo = min(color.r, min(color.g, color.b));
  float delta = hi - lo;
  if (delta <= 1e-8) return color * value;
  float h = hi == color.r ? (color.g - color.b) / delta :
    hi == color.g ? 2.0 + (color.b - color.r) / delta : 4.0 + (color.r - color.g) / delta;
  vec3 rgb = abs(fract(h / 6.0 + hue - 0.5 + vec3(0.0, 2.0/3.0, 1.0/3.0)) * 6.0 - 3.0);
  return value * mix(vec3(hi), hi * clamp(rgb - 1.0, 0.0, 1.0), clamp(saturation * delta / max(hi, 1e-8), 0.0, 1.0));
}`,
  voronoi: `struct StudioCell { float distanceToSite; vec3 color; vec3 position; };
StudioCell studioCells(vec3 p, float randomness, bool second) {
  vec3 cell = floor(p);
  float d1 = 1e8, d2 = 1e8;
  vec3 best = vec3(0.0), nextBest = best, tint = best, nextTint = best;
  for (int i = 0; i < 27; i++) {
    vec3 index = cell + vec3(i % 3, (i / 3) % 3, i / 9) - 1.0;
    vec3 seed = vec3(hashCell(index), hashCell(index + 19.3), hashCell(index + 51.7));
    vec3 site = index + seed * randomness;
    float d = dot(site - p, site - p);
    if (d < d1) {
      d2 = d1; nextBest = best; nextTint = tint;
      d1 = d; best = site; tint = seed;
    } else if (d < d2) {
      d2 = d; nextBest = site; nextTint = seed;
    }
  }
  return StudioCell(sqrt(second ? d2 : d1), second ? nextTint : tint, second ? nextBest : best);
}`,
};
