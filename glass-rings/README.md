# glass-rings

## Module TL;DR

A theme mod for the Claude desktop app's Code tab: two linked glass rings, centered on black, with
no glass over them. The app is neutral grey; only the accent and the `modified` and `merged` git colors
take the rings' hue, which the `ringHue` option (Ring hue, an Oklab hue in degrees, 276 by default)
sets. The rings are a GPU shader port of the Blender scene `mockups/blender/rings.py` in
custom-claude (outside this mod), framed smaller, shown dimmer and without the camera's reflection
off the glass. The shader traces the scene the way Cycles renders it (dispersion over 16
wavelengths, Cycles' indirect clamp, the AgX view) into a canvas fixed around the rings, about a
texel a Retina pixel in a 1512 by 945 window. After the start the rings fade in soft, are whole
within 2 seconds, and their edges and thin lines refine over the next 15 or so. The picture tilts up
to about 2 degrees toward the pointer, as a flat card, and eases back once the mouse rests. The
rings dim everywhere except near the window's sides, so Claude's words and the tool rows sit on them with no box,
in every pane; the person's messages sit on a smoked card, nearly opaque. Type is the sans face
at 14/20. Weak GPUs, mobile and Reduce Motion get a still vector drawing of the rings. Terminal and
editor sessions load the mod and draw nothing.

## Directory Layout

```
glass-rings/
├── .claude-plugin/plugin.json   # manifest
├── hooks/
│   ├── register.tsx      # hooks module: the colors, the look, the Backdrop render, the still SVG
│   ├── rings.ts          # the shader, in the claude-code/shader language (not GLSL)
│   ├── oklch.ts          # Oklab color math the colors are picked with
│   └── make-colors.js    # copied verbatim from the plugin-authoring skill; never edit
└── tests/look.test.tsx   # run with `claude plugin test`
```

## Core Abstractions & Shared Pieces

- `register` reads the `ringHue` option once; a change to it reloads the module. `session.start`
  sends `lookFor(ringHue)` once with `$.theme.set`: colors from `makeColors`, picked in Oklab from
  that hue, backdrop scene `glass-rings` with `glass: false` (`lookFor`'s comment says why), and
  the message styles. The `ui.render` hook on `Backdrop` draws
  `<Shader module="./rings.ts" values={{ turn }}>` over `stillFor`'s drawing in the option's color.
  `turn` is the option's hue less `BAND`'s, the rendered lavender's, and `show` turns the picture's
  hue by it in Oklab; the shader also reads the first two pointers.
- `rings.ts` traces into `fine`, a canvas of `FINE` texels over `CANVAS`, the part of the camera's
  sensor around the rings, so it doesn't depend on the window; outside it the picture is black. The
  comment above `FINE` says how the spots are spread over frames, and each pass's comment its part,
  in `shader({ passes })` order.
- The scene constants (ring axes, the lights' frames and radiances, `TINT`, `ABSORB`) are
  `rings.py`'s; `SPECTRUM` and `CHANCE` are printed by `mockups/blender/spectrum.py`.

## Agent Gotchas & Invariants (⚠️)

- ⚠️ The validator holds a frame to 10 ms on a fast GPU, counting every pass at its worst path
  whatever its branches skip, in a 1512 by 945 window only; that is why `UNITS` is 104, about 10,800
  spots a frame. A frame there is about 10 ms, and weak GPUs fall back to the still SVG. Past the cap
  the engine draws the picture at lower sharpness, which blurs it (the validator refuses only a frame
  still over the cap at half sharpness), so more `UNITS`, bounces or `TRIES` cost sharpness; check
  every change with `claude plugin validate`. It charges the spot buffers by a rounded size: `UNITS`
  108 costs as much as 112. Only `show` costs more in a bigger window. `fps: 60` is refused outright,
  so faster settling has to come from fewer spots in all, such as a lower `MOST`.
- ⚠️ Keep `fine` at about a texel a Retina pixel, and draw it with several reads a pixel. At a texel a
  point a Retina screen shows each texel as 2 by 2 pixels, which stair-steps edges and thickens the
  rainbow lines; one mipmapped read a pixel stair-steps edges on a 1x screen.
- ⚠️ `MOST` trades settling time for thin lines. At 32 the picture settles in about 17 seconds and
  the faintest lines thinner than a texel bead slightly; at 64 they come out whole but settling takes
  about 35, and at 4 they break into dots. A wider pixel filter doesn't help, and neither does
  sampling only the reflection more, since most thin lines are light through the glass.
- ⚠️ Leave out the camera's reflection off the glass. At the rings' outline it is a rim thinner than
  a texel, which the spots catch and miss in turn, so it shows as white dashes.
- ⚠️ The grain left at the rings' top edges is the far side of the same ring seen through the tube's
  edge, squeezed into stripes far thinner than a texel. Even 128 spots a texel leave it visible;
  Blender hides it only with its denoiser.
- ⚠️ Trace all 16 wavelengths at every spot. Giving wavelengths different spots, or adding cheap
  white-light spots for the shape, leaves colors from different spots where thin rainbow lines cross
  a pixel, which shows as rainbow speckle.
- ⚠️ The app hides a `shapes` draw whole, though the validator passes it, once the area it measures
  for the draw passes `cover`. It pads each triangle by 1.5 pixels and each point by a pixel past its
  size, so many small shapes count far more than they cover. That is why `land` and `fine` gather
  each spot rather than adding points into a buffer, and why `show` tilts the picture itself rather
  than drawing the canvas as a bent mesh. A `shapes` pass can't draw into `float: 32` either.
- ⚠️ `show` keeps the rings inside `FILL` of the window's width and height, except below `NARROW`
  width over height, where they keep their height, widening past `FILL` of the width; below `FILL`
  times `NARROW` their sides crop. `CANVAS` must stay a little
  larger than `RINGS`, or the rings' edges are cut off. `RINGS` is measured from the rings' outline
  on the sensor, twice their reach from its middle each way; measure it again when the scene changes.
  `stillFor`'s ellipses are drawn at this framing in a 1512 by 945 window: redraw them when `RINGS` or
  `FILL` changes. Its dimming is black at 1 − `MIDDLE` except within `SIDES` of that window's sides:
  change it with them.
- ⚠️ Don't go back to sphere tracing: marching both rings for every exit ray overran the shader's
  unrolled-size limit and the cap. Don't start `enter`'s quartic far from the ring either: in 32-bit
  floats it picks wrong roots there.
- ⚠️ `clamped` and `CLAMP` copy Cycles' indirect clamp (10 a channel, 30 on the sum). Blender's look
  depends on it: without it the dispersed bands come out far bluer.
- ⚠️ `mockups/rings.html` holds the same tracer in GLSL, tracing all 16 wavelengths at 2 by 2 spots a
  pixel at once, and `?compare` there scores it against the Blender render at rings.py's own framing
  and brightness, which keeps the reflection both leave out. Change both together. Its 2 by 2 spots
  look smooth only on a Retina screen; judge sharpness from a capture of the app's window at full
  size.
- ⚠️ Nothing boxes Claude's words or the tool rows, so they stay readable only through the rings'
  dimming. It can't follow the conversation: the shader's one clue to the layout, `composer`, is the
  main pane's prompt box alone, and the app stops updating it while an approval, a question, a menu
  or a dialog is open anywhere in the window, so a split pane's words would sit on bright rings. No
  style reaches the app's own cards in the transcript (the task list among them); the dimming keeps
  them readable too.
- ⚠️ Keep `glass: false`; `lookFor`'s comment says why, and why every surface is black. Only the
  window's first pane draws the theme, so that pane's session decides the glass for every pane.
- ⚠️ The look (colors, glass, message styles, the dimming and type) is designed in
  `mockups/rings.html`'s window mock, which derives the same colors from the same hue; change both
  together. A role's lightness there is a guess: `makeColors` keeps a role's hue and takes its
  lightness from the stock ramp.
- ⚠️ The hue turn brought `show` close to where the sharpness drops below 2, and decoding AgX's
  encoded output to turn it dropped it below, so `show` turns AgX's linear output and encodes once.
  Check `claude plugin validate` still prints `sharpness ... 2.00 fast` after any change to `show`.
- ⚠️ Import `./oklch` with no extension: `tsc` refuses a `.ts` in an import path, and the engine
  loads the bare one.
- ⚠️ Validate and test with the desktop app's bundled CLI
  (`~/Library/Application Support/Claude/claude-code/<version>/.../claude`): an older `claude` on the
  PATH doesn't know `Backdrop`. Tests see the Shader's `module` as the engine resolves it,
  `hooks/rings.ts`.
