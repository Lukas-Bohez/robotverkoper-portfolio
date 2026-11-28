/**
 * The brand colour of a company and of our own panel: one hex colour becomes the primary colour of the screens.
 *
 * The design works with three values per colour (assets/css/main.css): the colour itself for buttons
 * (`--figma-primary`, with light text on it), a soft background for badges and alerts (`--figma-primary-soft`) and
 * the text colour used on that background (`--figma-primary-text`). All three are worked out from the chosen colour so
 * the text stays readable: the colour is darkened until light text reaches a contrast of 4.5 on a button, and the text
 * on the soft background is moved towards black (light) or white (dark) until it reaches 4.5 there too.
 */

export interface BrandPreset {
  /** Looks up the name in the translations: `brand.colours.<key>` */
  key: string
  hex: string
}

/**
 * The colours a company asks for most: the 600-shade of the usual brand colours, so a logo keeps its character on a
 * screen. A company may still get any other `#rrggbb` of its own; these are only the quick choices.
 */
export const BRAND_PRESETS: BrandPreset[] = [
  { key: 'indigo', hex: '#4f46e5' },
  { key: 'blue', hex: '#2563eb' },
  { key: 'sky', hex: '#0284c7' },
  { key: 'cyan', hex: '#0891b2' },
  { key: 'teal', hex: '#0d9488' },
  { key: 'emerald', hex: '#059669' },
  { key: 'green', hex: '#16a34a' },
  { key: 'amber', hex: '#d97706' },
  { key: 'orange', hex: '#ea580c' },
  { key: 'red', hex: '#dc2626' },
  { key: 'rose', hex: '#e11d48' },
  { key: 'pink', hex: '#db2777' },
  { key: 'fuchsia', hex: '#c026d3' },
  { key: 'purple', hex: '#9333ea' },
  { key: 'violet', hex: '#7c3aed' },
  { key: 'slate', hex: '#475569' },
  { key: 'graphite', hex: '#334155' },
  { key: 'onyx', hex: '#111827' },
]

/** The colours of the design, for a company that has none */
export const BRAND_COLOURS = BRAND_PRESETS.map((preset) => preset.hex)

/** The colour of the design, for anything that is not a colour at all */
const DEFAULT_BRAND = '#4f46e5'

/** Where the panel remembers the colour of the seller himself (a company's colour lives at the platform) */
export const BRAND_KEY = 'seller-pwa.brand'

/** The light text the design puts on a primary button */
const ON_PRIMARY = '#fefeff'
/** The darkest text of the design, for a colour that is too light for white text */
const ON_LIGHT = '#0f172a'
/** What 4.5 means: the contrast a normal text needs (WCAG AA) */
export const READABLE = 4.5

export function isHexColour(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(value.trim())
}

function rgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace('#', '')
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ]
}

function hex([r, g, b]: [number, number, number]): string {
  const part = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value)))
      .toString(16)
      .padStart(2, '0')
  return `#${part(r)}${part(g)}${part(b)}`
}

/** `amount` is the share of `other`: 0 keeps the colour, 1 becomes `other` */
export function mix(colour: string, other: string, amount: number): string {
  const a = rgb(colour)
  const b = rgb(other)
  return hex([
    a[0] + (b[0] - a[0]) * amount,
    a[1] + (b[1] - a[1]) * amount,
    a[2] + (b[2] - a[2]) * amount,
  ])
}

/** How much light a colour gives off, from 0 (black) to 1 (white) */
export function luminance(colour: string): number {
  const channel = (value: number) => {
    const part = value / 255
    return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  }
  const [r, g, b] = rgb(colour)
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

/** The contrast between two colours, from 1 (none) to 21 (black on white) */
export function contrast(a: string, b: string): number {
  const first = luminance(a)
  const second = luminance(b)
  const light = Math.max(first, second)
  const dark = Math.min(first, second)
  return (light + 0.05) / (dark + 0.05)
}

/** The light or the dark text of the design, whichever reads better on this colour */
export function onColour(colour: string): string {
  return contrast(colour, ON_PRIMARY) >= contrast(colour, ON_LIGHT) ? ON_PRIMARY : ON_LIGHT
}

/** The worst contrast a colour has against any of the backgrounds it lands on */
function worstContrast(colour: string, backgrounds: string[]): number {
  return Math.min(...backgrounds.map((background) => contrast(colour, background)))
}

/** Darkens a colour until the text is readable on every background given (or until it cannot get darker) */
function darkenUntil(colour: string, backgrounds: string[], reaches: number): string {
  let current = colour
  for (let step = 0; step < 24 && worstContrast(current, backgrounds) < reaches; step++) {
    current = mix(current, '#000000', 0.12)
  }
  return current
}

/** Moves a colour towards white until it is readable on every background given */
function lightenUntil(colour: string, backgrounds: string[], reaches: number): string {
  let current = colour
  for (let step = 0; step < 24 && worstContrast(current, backgrounds) < reaches; step++) {
    current = mix(current, '#ffffff', 0.14)
  }
  return current
}

/** The backgrounds of the design (assets/css/main.css) the brand text can land on: the page and the cards */
export const SURFACES = {
  light: ['#ffffff', '#f8fafc'],
  dark: ['#1e293b', '#0f172a'],
}

export interface BrandVars {
  primary: string
  soft: string
  text: string
  onPrimary: string
}

/** The button colour and the text on it, nudged until that text really reaches the contrast */
function readableButton(colour: string): { primary: string; onPrimary: string } {
  const onPrimary = onColour(colour)
  const away = onPrimary === ON_PRIMARY ? '#000000' : '#ffffff'
  let primary = colour
  for (let step = 0; step < 24 && contrast(primary, onPrimary) < READABLE; step++) {
    primary = mix(primary, away, 0.12)
  }
  return { primary, onPrimary }
}

/**
 * The four values of one brand colour, for the light or the dark screens. A colour that cannot reach the contrast stays
 * as close as it gets: a readable screen is worth more than the exact colour of a brand.
 */
export function brandVars(colour: string, dark = false): BrandVars {
  const base = isHexColour(colour) ? colour.trim().toLowerCase() : DEFAULT_BRAND
  // On the dark screens a nearly black colour would disappear into the background: lift it until it is visible again
  const visible = dark && luminance(base) < 0.12 ? mix(base, '#ffffff', 0.35) : base
  const soft = mix(visible, dark ? '#0f172a' : '#ffffff', dark ? 0.82 : 0.9)
  // The text of the brand lands on the soft background (badges, alerts) and straight on the page or a card (links)
  const backgrounds = [soft, ...(dark ? SURFACES.dark : SURFACES.light)]
  const text = dark ? lightenUntil(visible, backgrounds, READABLE) : darkenUntil(visible, backgrounds, READABLE)
  return { ...readableButton(visible), soft, text }
}

/** The colour that was chosen for the panel itself, or null (the colours of the design) */
export function savedBrand(): string | null {
  try {
    const saved = localStorage.getItem(BRAND_KEY)
    return saved && isHexColour(saved) ? saved.toLowerCase() : null
  } catch {
    return null
  }
}

/** Remembers the colour of the panel, so the next visit starts with it */
export function rememberBrand(colour: string | null): void {
  try {
    if (colour) localStorage.setItem(BRAND_KEY, colour.toLowerCase())
    else localStorage.removeItem(BRAND_KEY)
  } catch {
    // Not kept: the choice applies until the page closes
  }
}

/**
 * Puts a brand colour on the whole page (or the colours of the design again when `colour` is null). The dark screens
 * need their own values, so the colour scheme of Nuxt UI is followed: `.dark` on <html>.
 */
export function applyBrand(colour: string | null): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const dark = root.classList.contains('dark')
  const vars = colour ? brandVars(colour, dark) : null
  const set = (name: string, value: string | undefined) => {
    if (value) root.style.setProperty(name, value)
    else root.style.removeProperty(name)
  }
  set('--figma-primary', vars?.primary)
  set('--figma-primary-soft', vars?.soft)
  set('--figma-primary-text', vars?.text)
  set('--figma-on-primary', vars?.onPrimary)
}

/** Light or dark screens: the choice of the person, or whatever the device prefers */
export type ColorMode = 'system' | 'light' | 'dark'

export const COLOR_MODES: ColorMode[] = ['system', 'light', 'dark']

/** Where the browser remembers the mode, so the first screen is already right */
export const MODE_KEY = 'seller-pwa.mode'

/** Does the device ask for dark screens? */
export function systemPrefersDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

/** What the screens really are: a choice, or what the device prefers */
export function resolveMode(mode: ColorMode): 'light' | 'dark' {
  if (mode === 'system') return systemPrefersDark() ? 'dark' : 'light'
  return mode
}

/**
 * Puts the mode on the page. Nuxt UI reads `.dark` on <html> for the dark tokens, and `color-scheme` makes the
 * scrollbars, the native dropdowns and the form controls follow: without it a dark screen keeps white scrollbars.
 */
export function applyMode(mode: ColorMode): void {
  if (typeof document === 'undefined') return
  const dark = resolveMode(mode) === 'dark'
  document.documentElement.classList.toggle('dark', dark)
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
}

export function savedMode(): ColorMode {
  try {
    const saved = localStorage.getItem(MODE_KEY)
    return COLOR_MODES.includes(saved as ColorMode) ? (saved as ColorMode) : 'system'
  } catch {
    return 'system'
  }
}

export function rememberMode(mode: ColorMode): void {
  try {
    localStorage.setItem(MODE_KEY, mode)
  } catch {
    // Not kept: the choice applies until the page closes
  }
}

