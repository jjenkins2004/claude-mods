// Oklab color math, to pick colors by lightness (0 to 1), chroma and hue (degrees).

const toSrgb = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)

function linearOf(L: number, C: number, h: number): [number, number, number] {
  const a = C * Math.cos((h * Math.PI) / 180)
  const z = C * Math.sin((h * Math.PI) / 180)
  const l = (L + 0.3963377774 * a + 0.2158037573 * z) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * z) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * z) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
}

/** A six-digit hex color, its chroma lowered as far as it must be to fit sRGB. */
export function oklch(L: number, C: number, h: number): string {
  const fits = (c: number) => linearOf(L, c, h).every(v => v >= -1e-4 && v <= 1 + 1e-4)
  let lo = 0
  let hi = C
  if (fits(C)) lo = C
  else {
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2
      if (fits(mid)) lo = mid
      else hi = mid
    }
  }
  const byte = (v: number) => Math.round(toSrgb(Math.min(Math.max(v, 0), 1)) * 255).toString(16).padStart(2, '0')
  return '#' + linearOf(L, lo, h).map(byte).join('')
}
