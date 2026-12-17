import {
  abs,
  atan,
  buffer,
  clamp,
  composer,
  cos,
  dot,
  exp,
  floor,
  fract,
  int,
  log,
  max,
  min,
  mix,
  mod,
  normalize,
  picture,
  pointer,
  pointerCount,
  pow,
  px,
  shader,
  signed,
  sign,
  sin,
  size,
  smoothstep,
  sqrt,
  step,
  table,
  turn,
  values,
  vec2,
  vec3,
  vec4,
} from 'claude-code/shader'
import type { Buffer, Pixel } from 'claude-code/shader'

// The scene of mockups/blender/rings.py, traced the way Cycles shades it, in
// linear light. Lengths are in meters and the axes are Blender's, with z up.
// Light paths are followed deterministically through the glass, once per
// wavelength, bouncing inside a few times. Unlike rings.py, the camera sees no
// reflection off the glass, only light through it.

const RING = 1
const TUBE = 0.17
// Each ring's axes and center in the world: linked, each lying 25 degrees from
// flat, tipped opposite ways.
const A_X = vec3(0.906308, 0.422618, 0)
const A_Y = vec3(0.383022, -0.821394, 0.422618)
const A_Z = vec3(0.178606, -0.383022, -0.906308)
const A_C = vec3(-0.634415, -0.295833, 0)
const B_X = vec3(0.906308, 0.422618, 0)
const B_Y = vec3(-0.383022, 0.821394, 0.422618)
const B_Z = vec3(0.178606, -0.383022, 0.906308)
const B_C = vec3(0.634415, 0.295833, 0)
const BOUND = 1.18 // a sphere around a ring's center that holds it
const TINT = vec3(0.85, 0.88, 1) // the glass's base color, once a pass through the glass
const ABSORB = vec3(2, 1.68, 0) // per meter: Volume Absorption's density times (1 - color)
const EYE = vec3(0, -7.8, 0)
const LENS = 85 // mm
const RINGS = vec2(41.6, 15.1) // mm: twice the rings' reach left or right and up or down from the sensor's middle
const FILL = 0.6 // the most of the window's width or height the rings take, down to NARROW
const NARROW = 1.6 // the window's width over its height below which the rings keep their height
const CANVAS = vec2(45, 22.5) // mm: the part of the sensor the buffers cover, the rings with a margin
const DIM = 0.65 // the shown color, against rings.py's: the same hues, darker, to sit behind the app
const BOUNCES = 4 // inside the glass, per wavelength
const TILT = 0.035 // rad, about 2 degrees: how far the rings turn toward a pointer at the window's edge
const LANE = 0.35 // the rings' brightness behind the conversation's column, so words read on them with no box
const FEATHER = 120 // points: how far the lane's darkening fades out past the prompt box's sides
const DEGREE = 0.0174532925 // rad
const CLAMP = 30 // the most one sample of light past the first surface may carry: Cycles' indirect clamp of 10, per channel

// 16 wavelengths spread over 380 to 700 nm, as Cycles traces them. Each row is
// a wavelength's sample weight in red, green and blue, and its index of
// refraction; CHANCE is how often Cycles picks it. The weights are Cycles' own,
// the CIE 1931 color matching functions under D65 in linear Rec. 709, divided
// by that chance, so one wavelength's sample carries what Cycles' would and
// clamps the same. The index follows Cauchy's equation through an IOR of 1.5
// at 587.6 nm and an Abbe number of 6. mockups/blender/spectrum.py makes both.
const SPECTRUM = table([
  [0.03092, -0.02677, 0.19167, 1.66045],
  [0.35899, -0.30697, 2.20862, 1.63316],
  [1.36333, -1.23287, 9.46272, 1.60958],
  [0.89001, -1.06503, 11.27806, 1.58908],
  [-0.62921, 0.14394, 5.68775, 1.57113],
  [-1.34371, 1.10827, 1.34307, 1.55534],
  [-1.93806, 2.16618, 0.15245, 1.54137],
  [-1.62967, 2.86493, -0.24376, 1.52895],
  [-0.23427, 2.55724, -0.30493, 1.51786],
  [1.72081, 1.75016, -0.25418, 1.50792],
  [3.80775, 0.73149, -0.16814, 1.49897],
  [5.3412, -0.05926, -0.09961, 1.49089],
  [4.35506, -0.31865, -0.04729, 1.48357],
  [2.57607, -0.24688, -0.02053, 1.47691],
  [1.16742, -0.12017, -0.00825, 1.47084],
  [0.37615, -0.03987, -0.00251, 1.46528],
])
const CHANCE = table([
  0.01173, 0.01759, 0.02596, 0.03748, 0.05241, 0.07008, 0.08832, 0.10338,
  0.11101, 0.10871, 0.09726, 0.08023, 0.06186, 0.04526, 0.03187, 0.02183,
])

const toRing = (v: vec3, k: number): vec3 =>
  k < 0.5 ? vec3(dot(v, A_X), dot(v, A_Y), dot(v, A_Z)) : vec3(dot(v, B_X), dot(v, B_Y), dot(v, B_Z))
const fromRing = (v: vec3, k: number): vec3 =>
  k < 0.5 ? vec3(A_X * v.x + A_Y * v.y + A_Z * v.z) : vec3(B_X * v.x + B_Y * v.y + B_Z * v.z)
const center = (k: number): vec3 => (k < 0.5 ? A_C : B_C)

const ringNormal = (p: vec3, k: number): vec3 => {
  const q = toRing(vec3(p - center(k)), k)
  return fromRing(normalize(vec3(q * (dot(q, q) - TUBE * TUBE - RING * RING * vec3(1, 1, -1)))), k)
}

const cbrt = (x: number): number => sign(x) * pow(abs(x), 1 / 3)

// Where a ray from a point on ring k's surface meets ring k again, or -1. The
// ring's quartic has a root at 0 there; dividing it out leaves a cubic, which
// stays accurate in 32-bit floats where the quartic does not.
const leave = (o: vec3, d: vec3, k: number): number => {
  const q = toRing(vec3(o - center(k)), k)
  const v = toRing(d, k)
  const n = dot(q, v)
  const h = (dot(q, q) - TUBE * TUBE - RING * RING) * 0.5
  const a = 4 * n
  const b = 4 * (n * n + RING * RING * v.z * v.z + h)
  const c = 8 * (h * n + RING * RING * q.z * v.z)
  const p = b - (a * a) / 3
  const r = (2 * a * a * a) / 27 - (a * b) / 3 + c
  const disc = (r * r) / 4 + (p * p * p) / 27
  let roots = vec3(0)
  if (disc > 0) {
    const s = sqrt(disc)
    roots = vec3(cbrt(-r / 2 + s) + cbrt(-r / 2 - s))
  } else {
    const spread = 2 * sqrt(-p / 3)
    const cosine = clamp(((1.5 * r) / p) * sqrt(-3 / p), -1, 1)
    const angle = atan(sqrt(1 - cosine * cosine), cosine) / 3
    roots = vec3(spread * cos(vec3(angle - vec3(0, 2.0943951, 4.1887902))))
  }
  roots = vec3(roots - a / 3)
  let best = 1e9
  for (let i = 0; i < 3; i++) {
    let t = roots[i]!
    for (let j = 0; j < 2; j++) t -= (((t + a) * t + b) * t + c) / ((3 * t + 2 * a) * t + b)
    if (t > 1e-3) best = min(best, t)
  }
  return best < 1e8 ? best : -1
}

// `enter` and `ringNormal` are adapted from https://www.shadertoy.com/view/4sBGDy,
// under its license:
//
// The MIT License
// Copyright © 2014 Inigo Quilez
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to
// deal in the Software without restriction, including without limitation the
// rights to use, copy, modify, merge, publish, distribute, sublicense, and/or
// sell copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions: The above copyright
// notice and this permission notice shall be included in all copies or
// substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS",
// WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED
// TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
// NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE
// FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
// TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR
// THE USE OR OTHER DEALINGS IN THE SOFTWARE.

// Where a ray from outside ring k meets it, or -1. Solves the ring's quartic
// (Inigo Quilez's ray-torus intersection) from where the ray enters a sphere
// around the ring, which keeps the coefficients small enough for 32-bit
// floats, then polishes the root with Newton's method.
const enter = (o: vec3, d: vec3, k: number): number => {
  let q = toRing(vec3(o - center(k)), k)
  const v = toRing(d, k)
  const b = dot(q, v)
  const h = b * b - dot(q, q) + BOUND * BOUND
  if (h < 0) return -1
  const start = max(-b - sqrt(h), 0)
  q = vec3(q + v * start)
  const R2 = RING * RING
  const r2 = TUBE * TUBE
  const n = dot(q, v)
  const e = (dot(q, q) - r2 - R2) / 2
  let k3 = n
  let k2 = n * n + R2 * v.z * v.z + e
  let k1 = e * n + R2 * q.z * v.z
  let k0 = e * e + R2 * q.z * q.z - R2 * r2
  // Where c1 nears 0, solve for 1/t instead.
  const flip = abs(k3 * (k3 * k3 - k2) + k1) < 0.01
  if (flip) {
    const swap = k1
    k1 = k3
    k3 = swap
    k0 = 1 / k0
    k1 *= k0
    k2 *= k0
    k3 *= k0
  }
  const c2 = (2 * k2 - 3 * k3 * k3) / 3
  const c1 = 2 * (k3 * (k3 * k3 - k2) + k1)
  const c0 = (k3 * (k3 * (-3 * k3 * k3 + 4 * k2) - 8 * k1) + 4 * k0) / 3
  const Q = c2 * c2 + c0
  const R = 3 * c0 * c2 - c2 * c2 * c2 - c1 * c1
  const g = R * R - Q * Q * Q
  let z = 0
  if (g < 0) {
    const sQ = sqrt(Q)
    const cosine = clamp(R / (sQ * Q), -1, 1)
    z = 2 * sQ * cos(atan(sqrt(1 - cosine * cosine), cosine) / 3)
  } else {
    const sQ = pow(sqrt(g) + abs(R), 1 / 3)
    z = sign(R) * abs(sQ + Q / sQ)
  }
  z = c2 - z
  let d1 = z - 3 * c2
  let d2 = z * z - 3 * c0
  if (abs(d1) < 1e-4) {
    if (d2 < 0) return -1
    d2 = sqrt(d2)
  } else {
    if (d1 < 0) return -1
    d1 = sqrt(d1 / 2)
    d2 = c1 / d1
  }
  let roots = vec4(-1)
  const near = d1 * d1 - z + d2
  if (near > 0) roots.xy = vec2(-d1 - k3 + vec2(-1, 1) * sqrt(near))
  const far = d1 * d1 - z - d2
  if (far > 0) roots.zw = vec2(d1 - k3 + vec2(-1, 1) * sqrt(far))
  if (flip) roots = vec4(2 / roots)
  let best = 1e9
  for (let i = 0; i < 4; i++) {
    const root = roots[i]!
    if (root > 0) best = min(best, root)
  }
  if (best > 1e8) return -1
  for (let j = 0; j < 2; j++) {
    const p = vec3(q + v * best)
    const a = dot(p, p) - R2 - r2
    best -= (a * a + 4 * R2 * (p.z * p.z - r2)) / (4 * a * dot(p, v) + 8 * R2 * p.z * v.z)
  }
  return start + best
}

// A rectangle light seen along a ray: its radiance where the ray meets its front.
const panel = (o: vec3, d: vec3, c: vec3, x: vec3, y: vec3, z: vec3, extent: vec2, radiance: vec3): vec3 => {
  const facing = dot(d, z)
  if (facing <= 0) return vec3(0)
  const t = dot(vec3(c - o), z) / facing
  const h = vec3(o + d * t - c)
  return t > 0 && abs(dot(h, x)) <= extent.x && abs(dot(h, y)) <= extent.y ? radiance : vec3(0)
}

// The lights of rings.py, unseen by the camera; radiance is watts times color
// over (area times pi), as Cycles gives an area light.
const sky = (o: vec3, d: vec3): vec3 =>
  vec3(
    panel(o, d, vec3(0.5, -3, 4), vec3(0.986394, 0.164399, 0), vec3(-0.130866, 0.785199, 0.605257), vec3(0.099504, -0.597022, 0.79603), vec2(2, 0.6), vec3(16.5786)) +
      panel(o, d, vec3(-5, -1, 0.5), vec3(0.196116, -0.980581, 0), vec3(0.095695, 0.019139, 0.995227), vec3(-0.9759, -0.19518, 0.09759), vec2(0.5, 2.5), vec3(11.1408, 19.0986, 31.831)) +
      panel(o, d, vec3(5, 0.5, -0.5), vec3(-0.099504, 0.995037, 0), vec3(0.098523, 0.009852, 0.995086), vec3(0.990148, 0.099015, -0.099015), vec2(0.5, 2.5), vec3(19.7352, 12.7324, 31.831)) +
      panel(o, d, vec3(0, 5, 2), vec3(-1, 0, 0), vec3(0, -0.371391, 0.928477), vec3(0, 0.928477, 0.371391), vec2(3, 0.125), vec3(127.324)) +
      panel(o, d, vec3(0, 5, -2.5), vec3(-1, 0, 0), vec3(0, 0.447214, 0.894427), vec3(0, 0.894427, -0.447214), vec2(3, 0.1), vec3(106.103)) +
      panel(o, d, vec3(0, 6, -1), vec3(-1, 0, 0), vec3(0, 0.164399, 0.986394), vec3(0, 0.986394, -0.164399), vec2(4, 1), vec3(1.19366, 0.99472, 3.97887)) +
      panel(o, d, vec3(0, -3, -4), vec3(1, 0, 0), vec3(0, -0.8, 0.6), vec3(0, -0.6, -0.8), vec2(2, 0.5), vec3(11.9366, 9.5493, 23.8732)),
  )

const reflect = (d: vec3, n: vec3): vec3 => vec3(d - 2 * dot(n, d) * n)

// GLSL's refract: eta is the near side's index over the far side's.
const refract = (d: vec3, n: vec3, eta: number): vec3 => {
  const c = dot(n, d)
  const k = 1 - eta * eta * (1 - c * c)
  return k < 0 ? vec3(0) : vec3(eta * d - (eta * c + sqrt(max(k, 0))) * n)
}

// Reflectance of a smooth dielectric; eta is the far side's index over the near side's.
const fresnel = (cosine: number, eta: number): number => {
  const sine2 = (1 - cosine * cosine) / (eta * eta)
  if (sine2 >= 1) return 1
  const c = sqrt(1 - sine2)
  const s = (cosine - eta * c) / (cosine + eta * c)
  const p = (eta * cosine - c) / (eta * cosine + c)
  return 0.5 * (s * s + p * p)
}

// One sample's light, scaled down as Cycles clamps it.
const clamped = (light: vec3): vec3 => {
  const sum = abs(light.r) + abs(light.g) + abs(light.b)
  return sum > CLAMP ? vec3(light * (CLAMP / sum)) : light
}

// Light from a ring a ray meets after leaving the glass: its reflection, and
// one pass straight through it, without bouncing inside. `carry` is what the
// ray's path has kept of the light so far, so each sample is clamped whole.
const glance = (p: vec3, d: vec3, k: number, ior: number, carry: vec3): vec3 => {
  const n = ringNormal(p, k)
  const f = fresnel(-dot(d, n), ior)
  const color = clamped(vec3(carry * f * sky(p, reflect(d, n))))
  const inside = refract(d, n, 1 / ior)
  const t = leave(p, inside, k)
  if (t < 0) return color
  const q = vec3(p + inside * t)
  const back = ringNormal(q, k)
  const g = fresnel(dot(inside, back), 1 / ior)
  if (g >= 1) return color
  const passed = vec3(carry * (1 - f) * (1 - g) * TINT * exp(vec3(ABSORB * -t)) * sky(q, refract(inside, vec3(-back), ior)))
  return vec3(color + clamped(passed))
}

// What a ray leaving ring k's surface sees, times `carry`.
const outside = (o: vec3, d: vec3, k: number, ior: number, carry: vec3): vec3 => {
  const self = leave(o, d, k)
  const other = enter(o, d, 1 - k)
  if (self > 0 && (other < 0 || self < other)) return glance(vec3(o + d * self), d, k, ior, carry)
  if (other > 0) return glance(vec3(o + d * other), d, 1 - k, ior, carry)
  return clamped(vec3(carry * sky(o, d)))
}

// The camera ray's first ring: (distance, ring), or -1s.
const front = (ray: vec3): vec2 => {
  const a = enter(EYE, ray, 0)
  const b = enter(EYE, ray, 1)
  if (a < 0 && b < 0) return vec2(-1)
  return a > 0 && (b < 0 || a < b) ? vec2(a, 0) : vec2(b, 1)
}

// The camera's ray through a spot of the canvas.
const canvasRay = (uv: vec2): vec3 => normalize(vec3((uv.x - 0.5) * CANVAS.x, LENS, (uv.y - 0.5) * CANVAS.y))

// The light through ring k, in linear light, for a camera ray that meets it at
// distance t, at wavelength i, weighted by its CHANCE.
const through = (ray: vec3, t: number, k: number, i: number): vec3 => {
  const p0 = vec3(EYE + ray * t)
  const n0 = ringNormal(p0, k)
  const cosine = -dot(ray, n0)
  const row = SPECTRUM.at(i)
  const ior = row.w
  let d = refract(ray, n0, 1 / ior)
  let at = p0
  let light = vec3(0)
  let weight = vec3(row.rgb * (1 - fresnel(cosine, ior)) * TINT)
  for (let b = 0; b < BOUNCES; b++) {
    const t = leave(at, d, k)
    if (t > 0) {
      at = vec3(at + d * t)
      weight = vec3(weight * exp(vec3(ABSORB * -t)))
      const n = ringNormal(at, k)
      const f = fresnel(dot(d, n), 1 / ior)
      if (f < 1) light = vec3(light + outside(at, refract(d, vec3(-n), ior), k, ior, vec3(weight * (1 - f))))
      weight = vec3(weight * f)
      d = reflect(d, vec3(-n))
    }
  }
  return vec3(CHANCE.at(i) * light)
}

// The validator holds a frame to 10 ms, so the rays are spread over frames,
// into a canvas fixed on the sensor rather than to the window: the rings look
// the same at every window size, only scaled.
// `fine` holds a texel's mean and spot count. Each frame traces UNITS by UNITS
// spots, each through all 16 wavelengths. The first FIRST spots give every
// cell of 2 by 2 texels one, in an order that fills an ever finer grid, so the
// picture comes in soft and sharpens. After that, spots go to cells at an edge,
// where a neighbor differs as shown, until a cell has MOST, a quarter to each
// texel. Edges then come out smooth and lines thinner than a texel nearly
// whole, while flat glass costs one spot a cell.
const FINE = vec2(2048, 1024) // the canvas, in texels: about a Retina pixel each in a 1512 by 945 window
const CELLS = vec2(1024, 512) // FINE's cells of 2 by 2 texels: 2^19 of them
const FIRST = 524288 // 2^19: a spot for every cell
const UNITS = 104 // a side of the square of spots traced a frame
const MOST = 32 // spots a cell at an edge gets
const EDGE = 0.02 // how much a neighbor must differ as `seen` shows it, 0 to 1 a channel
const TRIES = 16 // cells a spot looks at, at random, to find one at an edge

// Frames since the canvas started, plus 1, so a new buffer's 0 starts it at
// frame 0.
const clock: Buffer = buffer({ size: [1, 1], float: 32, filter: 'nearest' }, () =>
  vec4(min(clock.at(vec2(0)).r + 1, 1e6), 0, 0, 0),
)
const frames = (): number => clock.at(vec2(0)).r - 1

// The place of index i in a grid w wide, counted along rows.
const placeOf = (i: number, w: number): vec2 => {
  const row = floor((i + 0.5) / w)
  return vec2(i - row * w, row)
}
const firstFrames = (): number => -floor(-FIRST / (UNITS * UNITS))

// The first pass takes cells in the reversed bits of their Morton code, which
// fills a grid that halves its spacing each time the count doubles, across and
// down in turn. `spread`
// puts a number's low 10 bits on the even bits, `pack` undoes it, and `reverse`
// reverses the low 19 bits.
const spread = (v: int): int => {
  let x = int(v & 0x3ff)
  x = int((x | (x << 8)) & 0x00ff00ff)
  x = int((x | (x << 4)) & 0x0f0f0f0f)
  x = int((x | (x << 2)) & 0x33333333)
  return int((x | (x << 1)) & 0x55555555)
}
const pack = (v: int): int => {
  let x = int(v & 0x55555555)
  x = int((x | (x >>> 1)) & 0x33333333)
  x = int((x | (x >>> 2)) & 0x0f0f0f0f)
  x = int((x | (x >>> 4)) & 0x00ff00ff)
  return int((x | (x >>> 8)) & 0x0000ffff)
}
const reverse = (v: int): int => {
  let x = v
  x = int(((x >>> 1) & 0x55555555) | ((x & 0x55555555) << 1))
  x = int(((x >>> 2) & 0x33333333) | ((x & 0x33333333) << 2))
  x = int(((x >>> 4) & 0x0f0f0f0f) | ((x & 0x0f0f0f0f) << 4))
  x = int(((x >>> 8) & 0x00ff00ff) | ((x & 0x00ff00ff) << 8))
  x = int((x >>> 16) | (x << 16))
  return int(x >>> 13)
}

// A spot within a texel: its center, then the R2 sequence, which spreads any
// run of spots evenly.
const spotAt = (n: number): vec2 => fract(vec2(0.5 + n * vec2(0.7548776662, 0.569840291)))

const hash = (a: int, b: int): int => {
  let h = int((a * 0x27d4eb2d) ^ (b * 0x165667b1))
  h = int(h ^ (h >>> 15))
  h = int(h * 0x2c1b3c6d)
  h = int(h ^ (h >>> 12))
  h = int(h * 0x297a2d39)
  return int(h ^ (h >>> 15))
}

// A spot's t-th try maps spot k to cell (k * step + shift) mod 2^19, with a new
// step and shift each frame. The step is odd, so the map runs backwards too,
// and a cell can find the spot that tried it. `tries` holds each try's step,
// shift and the step's inverse, all mod 2^19, so floats hold them whole.
const MASK = FIRST - 1
const tries: Buffer = buffer({ size: [TRIES, 1], float: 32, filter: 'nearest' }, (p: Pixel) => {
  const f = int(frames())
  const step = int(hash(f, int(2 * p.cell.x)) | 1)
  let back = step // step's inverse mod 2^32, by Newton's method
  for (let j = 0; j < 4; j++) back = int(back * int(2 - step * back))
  return vec4(signed(int(step & MASK)), signed(int(hash(f, int(2 * p.cell.x + 1)) & MASK)), signed(int(back & MASK)), 0)
})
const cellTried = (k: number, t: number): number => {
  const m = tries.at(vec2(t, 0))
  return signed(int(int(int(k) * int(m.x) + int(m.y)) & MASK))
}
const spotTrying = (i: number, t: number): number => {
  const m = tries.at(vec2(t, 0))
  return signed(int(int(int(int(i) - int(m.y)) * int(m.z)) & MASK))
}

// Each cell as shown before the hue turn, and its spot count, from the canvas's mip
// level of cells: edges are judged here, since a step too faint to find in linear light
// can still show in the dark glass.
const seen: Buffer = buffer({ size: CELLS, float: 16, filter: 'nearest' }, (p: Pixel) => {
  const cell = fine.sample(p.uv, 1)
  return vec4(vec3(encode(agx(cell.rgb)) * DIM), cell.a * 4)
})

// 1 where a cell needs more spots: once the first pass is done, until it has
// MOST, while any neighbor differs by more than EDGE.
const need: Buffer = buffer({ size: CELLS, float: 16, filter: 'nearest' }, (p: Pixel) => {
  if (frames() < firstFrames()) return vec4(0)
  const self = seen.at(p.cell)
  if (self.a >= MOST) return vec4(0)
  let edge = 0
  for (const o of [vec2(-1, -1), vec2(0, -1), vec2(1, -1), vec2(-1, 0), vec2(1, 0), vec2(-1, 1), vec2(0, 1), vec2(1, 1)]) {
    const d = abs(vec3(seen.at(vec2(p.cell + o)).rgb - self.rgb))
    if (max(d.x, max(d.y, d.z)) > EDGE) edge = 1
  }
  return vec4(edge, 0, 0, 0)
})

// Each spot's job: its texel by index along FINE's rows, which of that
// texel's spots it is, and its cell by index; -1s for none.
const pick: Buffer = buffer({ size: [UNITS, UNITS], float: 32, filter: 'nearest' }, (p: Pixel) => {
  const k = p.cell.y * UNITS + p.cell.x
  const f = frames()
  if (f < firstFrames()) {
    const j = k + UNITS * UNITS * f
    if (j >= FIRST) return vec4(-1)
    const code = reverse(int(j))
    const cell = vec2(signed(pack(code)), signed(pack(int(code >>> 1))))
    return vec4(cell.y * 2 * FINE.x + cell.x * 2, 0, cell.y * CELLS.x + cell.x, 0)
  }
  let target = -1
  for (let t = 0; t < TRIES; t++) {
    const i = cellTried(k, t)
    if (target < 0 && need.at(placeOf(i, CELLS.x)).r > 0.5) target = i
  }
  if (target < 0) return vec4(-1)
  const cell = placeOf(target, CELLS.x)
  const n = seen.at(cell).a
  const quarter = mod(n, 4)
  const texel = vec2(cell * 2 + vec2(mod(quarter, 2), floor(quarter / 2)))
  return vec4(texel.y * FINE.x + texel.x, floor(n / 4), target, 0)
})

// A picked spot's camera ray.
const rayOf = (job: vec4): vec3 => canvasRay(vec2((placeOf(job.x, FINE.x) + spotAt(job.y)) / FINE))

// Each spot's first ring, found once rather than at every wavelength:
// (distance, ring), or -1s.
const fronts: Buffer = buffer({ size: [UNITS, UNITS], float: 32, filter: 'nearest' }, (p: Pixel) => {
  const job = pick.at(p.cell)
  if (job.x < 0) return vec4(-1)
  return vec4(front(rayOf(job)), 0, 0)
})

// Each spot's light: it runs once a wavelength, summing them.
const spots: Buffer = buffer({ size: [UNITS, UNITS], float: 32, filter: 'nearest', repeat: 16 }, (p: Pixel) => {
  const hit = fronts.at(p.cell)
  if (hit.x < 0) return vec4(0)
  const last = turn === 0 ? vec4(0) : spots.at(p.cell)
  return vec4(vec3(last.rgb + through(rayOf(pick.at(p.cell)), hit.x, hit.y, turn)), 0)
})

// The spot that lands in each cell this frame, and its texel by index; -1s for
// none. In the first pass a cell works out whether its turn falls in this
// frame, for its first texel; after it, a cell finds a spot that picked it by
// running each try backwards, and takes the first.
const land: Buffer = buffer({ size: CELLS, float: 32, filter: 'nearest' }, (p: Pixel) => {
  const f = frames()
  const index = p.cell.y * CELLS.x + p.cell.x
  if (f < firstFrames()) {
    const k = signed(reverse(int(spread(int(p.cell.x)) | (spread(int(p.cell.y)) << 1)))) - UNITS * UNITS * f
    return k >= 0 && k < UNITS * UNITS ? vec4(k, p.cell.y * 2 * FINE.x + p.cell.x * 2, 0, 0) : vec4(-1)
  }
  for (let t = 0; t < TRIES; t++) {
    const k = spotTrying(index, t)
    if (k < UNITS * UNITS) {
      const job = pick.at(placeOf(k, UNITS))
      if (job.z === index) return vec4(k, job.x, 0, 0)
    }
  }
  return vec4(-1)
})

// The canvas in linear light: each texel's mean of its spots, and in alpha how
// many. Its mip levels average texels, for drawing it smaller. A cell's spot
// from the first pass also stands in for its other three texels, counted 0, so
// each one's own first spot replaces it.
const fine: Buffer = buffer({ size: FINE, float: 16, filter: 'mipmap' }, (p: Pixel) => {
  const last = frames() === 0 ? vec4(0) : fine.at(p.cell)
  const got = land.at(floor(p.cell / 2))
  if (got.x < 0) return last
  const spot = vec3(spots.at(placeOf(got.x, UNITS)).rgb)
  if (got.y !== p.cell.y * FINE.x + p.cell.x) return frames() < firstFrames() ? vec4(spot, 0) : last
  const n = last.a + 1
  return vec4(vec3((last.rgb * last.a + spot) / n), n)
})

// Blender's AgX view, as a formula fitted to OpenColorIO's AgX on the scene's
// colors: within 1.5/255 of it on average, 7.6/255 at the 99th percentile.
// Gives linear sRGB, 0 to 1, for `encode`.
const agx = (c: vec3): vec3 => {
  let x = vec3(
    dot(vec3(0.603952218, 0.278093251, 0.079615059), c),
    dot(vec3(0.092223224, 0.797951279, 0.090567415), c),
    dot(vec3(0.082195605, 0.144947141, 0.733717783), c),
  )
  x = clamp(vec3((log(max(x, 1e-10)) / log(2) + 8.033895098) / (3.578234575 + 8.033895098)), 0, 1)
  x = vec3((((((14.999450351 * x - 38.524100545) * x + 32.682677511) * x - 9.697264138) * x + 1.201486141) * x - 0.00002014) * x + 0.000704588)
  x = vec3(
    dot(vec3(2.433897182, -0.679796204, -0.226200516), x),
    dot(vec3(-0.19795561, 1.67512974, 0.024302089), x),
    dot(vec3(-0.276759695, -0.244799459, 2.035790927), x),
  )
  return clamp(pow(max(x, 0), vec3(1.086099594)), 0, 1)
}

// Linear sRGB, 0 to 1, encoded for the screen.
const encode = (x: vec3): vec3 => mix(vec3(12.92 * x), vec3(1.055 * pow(x, vec3(1 / 2.4)) - 0.055), step(0.0031308, x))

// How far the mod's Ring hue option turns the rings' hue, in degrees: 0 shows
// them as rendered.
const hue = values({ turn: [-180, 180] })

// Linear sRGB c turned by `angle` radians of hue in Oklab, which keeps its
// lightness and chroma, so the rings take any hue and stay as bright.
const turnHue = (c: vec3, angle: number): vec3 => {
  const lms = pow(
    vec3(
      dot(vec3(0.4122214708, 0.5363325363, 0.0514459929), c),
      dot(vec3(0.2119034982, 0.6806995451, 0.1073969566), c),
      dot(vec3(0.0883024619, 0.2817188376, 0.6299787005), c),
    ),
    vec3(1 / 3),
  )
  const L = dot(vec3(0.2104542553, 0.793617785, -0.0040720468), lms)
  const a = dot(vec3(1.9779984951, -2.428592205, 0.4505937099), lms)
  const b = dot(vec3(0.0259040371, 0.7827717662, -0.808675766), lms)
  const ta = cos(angle) * a - sin(angle) * b
  const tb = sin(angle) * a + cos(angle) * b
  const back = vec3(
    L + 0.3963377774 * ta + 0.2158037573 * tb,
    L - 0.1055613458 * ta - 0.0638541728 * tb,
    L - 0.0894841775 * ta - 1.291485548 * tb,
  )
  const cube = vec3(back * back * back)
  return clamp(
    vec3(
      dot(vec3(4.0767416621, -3.3077115913, 0.2309699292), cube),
      dot(vec3(-1.2684380046, 2.6097574011, -0.3413193965), cube),
      dot(vec3(-0.0041960863, -0.7034186147, 1.707614701), cube),
    ),
    0,
    1,
  )
}

// The rings' turn toward the pointers: x toward their side and y toward their
// height, each -1 to 1 at the window's edges. A pointer eases in over half a
// second as it comes and out over a second as it lifts. A mouse lifts once it
// rests and comes back as a new pointer when it moves, so two pointers cover
// the old one easing out while the new one eases in.
const lean = (): vec2 => {
  let sum = vec2(0)
  for (let i = 0; i < 2; i++) {
    if (i < pointerCount) {
      const q = pointer(i)
      const weight = smoothstep(0, 0.5, q.age) * (1 - smoothstep(0, 1, q.gone))
      sum = vec2(sum + clamp(vec2((q.at / size) * 2 - 1), -1, 1) * weight)
    }
  }
  return clamp(sum, -1, 1)
}

// The scene through Blender's AgX view, its hue turned by `hue`, dimmed and
// tilted by `lean`. The rings sit centered, as wide as FILL of the window or as
// tall, whichever is less, but never shorter than in a window NARROW times as
// wide as it is tall, which in a narrower window widens them past FILL and,
// under FILL * NARROW, crops their sides. The turn tilts the picture as a flat card through the rings'
// middle: the glass at sensor spot s shows at
// s / (1 + turn . s / LENS), so each pixel reads the canvas at
// s / (1 - turn . s / LENS). Turning by the glass's own depth would add
// parallax, but the validator charges that math so heavily that the picture
// would lose its sharpness, as it does for reads at spots that depend on a
// buffer. Each pixel averages four reads of the canvas in a rotated grid, which
// smooths edges as Blender's pixel filter does, each at the mip level whose
// texels are about half a pixel. During the first pass the level is at least
// as coarse as the grid of cells filled so far, where 4 times alpha is the
// share of cells filled and divides it out. Last, the rings darken in a lane over
// the prompt box's width, where the conversation's column stands above it; a
// window with no prompt box has no lane.
const show = picture((p: Pixel) => {
  const aspect = size.x / size.y
  const across = (aspect * max(RINGS.x / max(aspect, NARROW), RINGS.y)) / FILL
  const scale = vec2(vec2(across, across / aspect) / CANVAS) // the canvas's uv per window uv
  const shown = vec2((p.uv - 0.5) * scale + 0.5)
  const sensor = vec2((shown - 0.5) * CANVAS) // mm
  const uv = vec2(sensor / (1 - dot(lean() * TILT, sensor) / LENS) / CANVAS + 0.5)
  if (min(uv.x, uv.y) < 0 || max(uv.x, uv.y) > 1) return vec4(0, 0, 0, 1)
  const f = frames()
  const pixel = vec2((scale * px) / size) // a pixel, in the canvas's uv
  let lod = max(log((FINE.x * pixel.x) / 2) / log(2), 0)
  if (f < firstFrames()) lod = max(lod, 1 + (0.5 * log(FIRST / min((f + 1) * UNITS * UNITS, FIRST))) / log(2))
  let sum = vec4(0)
  for (const o of [vec2(0.125, 0.375), vec2(0.375, -0.125), vec2(-0.125, -0.375), vec2(-0.375, 0.125)]) {
    sum = vec4(sum + fine.sample(vec2(uv + o * pixel), lod))
  }
  const color = f < firstFrames() ? vec3(sum.rgb / max(4 * sum.a, 1e-6)) : vec3(sum.rgb / 4)
  const fade = clamp(f / 15, 0, 1)
  const feather = FEATHER / size.x
  const lane =
    smoothstep(composer.x - feather, composer.x, p.uv.x) *
    (1 - smoothstep(composer.z, composer.z + feather, p.uv.x)) *
    step(1e-3, composer.z - composer.x)
  return vec4(vec3(encode(turnHue(agx(color), hue.turn * DEGREE)) * DIM * fade * mix(1, LANE, lane)), 1)
})

export default shader({ fps: 30, passes: [clock, tries, seen, need, pick, fronts, spots, land, fine, show] })
