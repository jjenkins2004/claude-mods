import type { On, ThemeSetArgs } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const START = { cwd: '/tmp/project', surface: 'desktop', isInteractive: true } as const
const BACKDROP = {
  plugin: 'glass-rings',
  component: 'Backdrop',
  props: { scene: 'glass-rings', plugin: 'glass-rings', glass: false },
} as const

// Stands in for the engine under the plugin's hooks and records each look passed to theme.set.
const engine = (on: On): ThemeSetArgs[] => {
  const looks: ThemeSetArgs[] = []
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('theme.set', (_, e) => {
    looks.push(e)
    return { value: { isDrawn: true, requestId: 'look' } }
  })
  return looks
}

test('the look is the rings behind clear glass, with messages on smoked cards', async ($, on) => {
  const looks = engine(on)

  await $.session.start(START)

  expect(looks[0]?.backdrop).toEqual({ scene: 'glass-rings', glass: { blur: 0, tint: '#000000', opacity: 0 } })
  expect(looks[0]?.style?.AssistantMessage).toEqual(expect.objectContaining({ backgroundColor: '#141414e0' }))
})

test('the desktop backdrop plays the shader over the still rings', async $ => {
  const ui = await $.ui.mount({ ...BACKDROP, surface: 'desktop' })

  expect((await ui.find({ type: 'Shader' }))?.props['module']).toBe('hooks/rings.ts')
  expect(await ui.find({ type: 'Svg' })).toBeDefined()
  await ui.unmount()
})

// The turn the backdrop's shader gets, in degrees.
const turnOf = async ($: Engine) => {
  const ui = await $.ui.mount({ ...BACKDROP, surface: 'desktop' })
  const values = (await ui.find({ type: 'Shader' }))?.props['values'] as { turn: number }
  await ui.unmount()
  return values.turn
}

test('by default the shader shows the rings as rendered', async $ => {
  expect(Math.round(await turnOf($))).toBe(0)
})

test('the Ring hue option turns the rings to its hue', { options: { ringHue: 150 } }, async $ => {
  // 150 less the rendered lavender's 275.9 degrees.
  expect(Math.round(await turnOf($))).toBe(-126)
})
