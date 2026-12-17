import type { Register, ThemeSetArgs } from 'claude-code'

import { makeColors } from './make-colors.js'
import { oklch } from './oklch'

const SCENE = 'glass-rings'

// The lavender the rings' lit bands come out as in the render, #acb6e9, before the Ring hue option
// turns it.
const BAND = { L: 0.7863, C: 0.0735, h: 275.95 }

// A quiet role color of hue own and lightness L beside rings of hue h. Within 50 degrees of h it
// turns darker, a little stronger and 10 degrees further from it, so the accent never shares a
// color with an error, a warning or a success.
function role(own: number, L: number, h: number): string {
  const away = ((own - h + 540) % 360) - 180
  return Math.abs(away) < 50 ? oklch(0.66, 0.1, own + (away >= 0 ? 10 : -10)) : oklch(L, 0.07, own)
}

const ANCHORS = {
  'surface-0': '#000000',
  'surface-1': '#000000',
  'surface-2': '#000000',
  'surface-3': '#000000',
  'text-primary': '#ededed',
  'text-secondary': '#b0b0b0',
  'text-muted': '#8c8c8c',
} as const
// The ramp would fade these steps to black between `text-muted` and the black surfaces; held at the
// greys a #242424 `surface-3` gives them, for icons and chart lines.
const MID_GRAYS = {
  450: '#7e7e7e',
  500: '#707070',
  550: '#636363',
  600: '#565656',
  650: '#494949',
  700: '#3c3c3c',
  750: '#303030',
} as const
// The look beside rings of hue h. The accent and the `modified` and `merged` git colors take h, so
// the Ring hue option recolors them with the rings; everything else is neutral grey.
// There is no glass. With any glass the app lays its tint, forced opaque, at 70% or more over each
// split pane but the focused one, which hides the rings there. Without it the sidebar, title bar
// and the strip behind the prompt are solid `surface-1`, and the message box and menus solid
// `surface-3` (the app's `surface-popover`), so every surface is black like the page.
// Claude's words and the tool rows get no box: the shader dims the rings instead, all but the
// window's sides. The person's messages sit on a nearly opaque card, its corner nearest them tucked
// in.
function lookFor(h: number): ThemeSetArgs {
  const roles = {
    accent: oklch(0.8, 0.12, h),
    danger: role(25, 0.72, h),
    success: role(155, 0.78, h),
    warning: role(80, 0.82, h),
    pro: '#e6e6e6',
  }
  const { theme } = makeColors({
    label: 'Glass rings',
    only: 'dark',
    roles,
    dark: {
      gray: { anchors: ANCHORS, stops: MID_GRAYS },
      git: {
        added: roles.success,
        removed: roles.danger,
        modified: roles.accent,
        merged: oklch(0.7, 0.12, h),
        closed: roles.danger,
        conflicting: roles.warning,
        draft: ANCHORS['text-muted'],
      },
    },
  })
  return {
    colors: theme,
    backdrop: { scene: SCENE, glass: false },
    style: {
      Text: { fontFamily: ['sans'], fontSize: 14, lineHeight: 20 },
      Heading: { fontFamily: ['sans'], fontSize: 15, lineHeight: 20, fontWeight: 'medium' },
      UserMessage: { backgroundColor: '#262626e6', borderColor: '#ffffff26', borderWidth: 1, radius: [14, 14, 4, 14], paddingX: 16, paddingY: 10 },
    },
  }
}

// The rings the app shows where the shader doesn't play: on mobile, under
// Reduce Motion, on weak GPUs, or when the shader fails. Each ring is a flat
// band in the color `band` where the shader frames it in a 1512 by 945 window, as
// dim as its glass, and dimmed again except near the window's sides, as the shader does.
const stillFor = (band: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1512 945" preserveAspectRatio="xMidYMid slice">
<defs><linearGradient id="dimmed"><stop offset="0" stop-opacity="0"/><stop offset="0.106" stop-opacity="0.65"/><stop offset="0.894" stop-opacity="0.65"/><stop offset="1" stop-opacity="0"/></linearGradient></defs>
<rect width="1512" height="945" fill="#000"/>
<g fill="none">
<ellipse cx="595" cy="461" rx="250" ry="100" transform="rotate(-9 595 461)" stroke="${band}" stroke-opacity="0.65" stroke-width="81"/>
<ellipse cx="901" cy="482" rx="231" ry="85" transform="rotate(13 901 482)" stroke="${band}" stroke-opacity="0.65" stroke-width="81"/>
</g>
<rect width="1512" height="945" fill="url(#dimmed)"/>
</svg>`

export const register: Register = (on, options) => {
  // The engine checks the option against the manifest's number type and fills in its default.
  const hue = options['ringHue'] as number
  const look = lookFor(hue)
  const still = stillFor(oklch(BAND.L, BAND.C, hue))
  // How far the shader turns the rendered rings' hue, -180 to 180 degrees.
  const turn = ((hue - BAND.h + 540) % 360) - 180

  on('session.start', async ($, e, next) => {
    await $.theme.set(look)
    return next(e)
  })

  on('ui.render', { component: 'Backdrop' }, ($, e, next) => {
    if ((e.surface !== 'desktop' && e.surface !== 'mobile') || e.props.plugin !== 'glass-rings') {
      return next(e)
    }
    const { Shader, Svg } = $.ui.resolve(e)

    return (
      <Shader module="./rings.ts" values={{ turn }}>
        <Svg source={still} alt="Two linked glass rings on black" />
      </Shader>
    )
  })
}
