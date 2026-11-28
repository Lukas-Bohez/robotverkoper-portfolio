import { describe, expect, it } from 'vitest'
import {
  BRAND_PRESETS,
  brandVars,
  contrast,
  isHexColour,
  luminance,
  mix,
  onColour,
  READABLE,
  SURFACES,
} from '../brand'

describe('a brand colour', () => {
  it('is a hex colour with six digits, in either letter case', () => {
    expect(isHexColour('#4f46e5')).toBe(true)
    expect(isHexColour('#4F46E5')).toBe(true)
    expect(isHexColour(' #4f46e5 ')).toBe(true)
    expect(isHexColour('4f46e5')).toBe(false)
    expect(isHexColour('#4f4')).toBe(false)
    expect(isHexColour('#gggggg')).toBe(false)
    expect(isHexColour('')).toBe(false)
  })

  it('mixes, measures light and measures the contrast', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080')
    expect(mix('#4f46e5', '#ffffff', 1)).toBe('#ffffff')
    expect(mix('#4f46e5', '#ffffff', 0)).toBe('#4f46e5')
    expect(luminance('#000000')).toBe(0)
    expect(luminance('#ffffff')).toBeCloseTo(1, 5)
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0)
    expect(contrast('#4f46e5', '#4f46e5')).toBeCloseTo(1, 5)
  })

  it('puts light text on a dark colour and dark text on a light one', () => {
    expect(onColour('#4f46e5')).toBe('#fefeff')
    expect(onColour('#facc15')).toBe('#0f172a')
  })
})

describe('the colours of a brand', () => {
  const presets = BRAND_PRESETS.map((preset) => preset.hex)

  it('offers a set of well-known colours, all valid and all different', () => {
    expect(BRAND_PRESETS.length).toBeGreaterThanOrEqual(12)
    expect(new Set(presets).size).toBe(presets.length)
    for (const { key, hex } of BRAND_PRESETS) {
      expect(key).toMatch(/^[a-z]+$/)
      expect(isHexColour(hex)).toBe(true)
    }
  })

  it('keeps the text readable on the light screens, for every colour', () => {
    for (const colour of presets) {
      const vars = brandVars(colour)
      // The text on a button and the text on a soft badge are readable
      expect(contrast(vars.primary, vars.onPrimary)).toBeGreaterThanOrEqual(READABLE)
      expect(contrast(vars.text, vars.soft)).toBeGreaterThanOrEqual(READABLE)
    }
  })

  it('keeps the text readable on the dark screens too, for every colour', () => {
    for (const colour of presets) {
      const vars = brandVars(colour, true)
      expect(contrast(vars.primary, vars.onPrimary)).toBeGreaterThanOrEqual(READABLE)
      expect(contrast(vars.text, vars.soft)).toBeGreaterThanOrEqual(READABLE)
    }
  })

  it('lifts a nearly black colour on a dark screen, so a button does not disappear', () => {
    const dark = brandVars('#111827', true)
    expect(luminance(dark.primary)).toBeGreaterThan(luminance('#111827'))
    // ... and it stays exactly the colour on the light screens
    expect(brandVars('#111827').primary).toBe('#111827')
  })

  it('darker choices stay readable, so a black brand keeps working', () => {
    const vars = brandVars('#000000')
    expect(contrast(vars.primary, vars.onPrimary)).toBeGreaterThanOrEqual(READABLE)
    expect(contrast(vars.text, vars.soft)).toBeGreaterThanOrEqual(READABLE)
  })

  it('falls back to the first colour when the input is not a colour', () => {
    const fallback = brandVars(BRAND_PRESETS[0]!.hex)
    expect(brandVars('rood')).toEqual(fallback)
    expect(brandVars('')).toEqual(fallback)
  })
})

describe('a bright brand colour such as banana yellow', () => {
  // Colours people pick that are bright: the button stays the colour, the TEXT of the brand gets darker (or lighter)
  const bright = ['#ffe135', '#ffff00', '#fde047', '#ffffff', '#00ffff', '#a3e635']

  it('keeps every text of the brand readable on the page, the cards and the soft background, light and dark', () => {
    for (const colour of [...bright, ...BRAND_PRESETS.map((preset) => preset.hex)]) {
      for (const dark of [false, true]) {
        const vars = brandVars(colour, dark)
        const backgrounds = [vars.soft, ...(dark ? SURFACES.dark : SURFACES.light)]
        for (const background of backgrounds) {
          expect(contrast(vars.text, background), `${colour} ${dark ? 'dark' : 'light'} on ${background}`).toBeGreaterThanOrEqual(READABLE)
        }
      }
    }
  })

  it('keeps the button the colour that was chosen, with dark text on it', () => {
    const vars = brandVars('#ffe135')
    expect(vars.primary).toBe('#ffe135')
    expect(vars.onPrimary).toBe('#0f172a')
    expect(contrast(vars.primary, vars.onPrimary)).toBeGreaterThanOrEqual(READABLE)
  })

  it('does not use the bright colour itself as text on a light screen', () => {
    const vars = brandVars('#ffe135')
    expect(vars.text).not.toBe(vars.primary)
    expect(contrast('#ffe135', '#ffffff')).toBeLessThan(READABLE)
    expect(contrast(vars.text, '#ffffff')).toBeGreaterThanOrEqual(READABLE)
  })
})
