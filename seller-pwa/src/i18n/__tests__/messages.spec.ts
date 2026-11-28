import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import de from '@/locales/de.json'
import en from '@/locales/en.json'
import fr from '@/locales/fr.json'
import nl from '@/locales/nl.json'

/** The dotted paths of every text in a language file */
function paths(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix]
  return Object.entries(value).flatMap(([key, child]) => paths(child, prefix ? `${prefix}.${key}` : key))
}

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === '__tests__' || name === 'locales' ? [] : sources(path)
    return /\.(vue|ts)$/.test(path) ? [path] : []
  })
}

const nlPaths = new Set(paths(nl))
const enPaths = new Set(paths(en))

describe('the four languages', () => {
  it('Dutch and English have exactly the same texts (the two complete languages)', () => {
    expect([...nlPaths].filter(key => !enPaths.has(key))).toEqual([])
    expect([...enPaths].filter(key => !nlPaths.has(key))).toEqual([])
  })

  it('French and German have exactly the texts of English: nothing falls back on English any more', () => {
    expect([...enPaths].filter(key => !new Set(paths(fr)).has(key))).toEqual([])
    expect([...enPaths].filter(key => !new Set(paths(de)).has(key))).toEqual([])
    expect(paths(fr).filter(key => !enPaths.has(key))).toEqual([])
    expect(paths(de).filter(key => !enPaths.has(key))).toEqual([])
  })

  it('every language keeps every {placeholder} and every plural bar of English', () => {
    const texts = (value: unknown, prefix = ''): Record<string, string> =>
      typeof value === 'object' && value !== null
        ? Object.assign({}, ...Object.entries(value).map(([key, child]) => texts(child, prefix ? `${prefix}.${key}` : key)))
        : { [prefix]: String(value) }
    const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()
    const english = texts(en)
    for (const [name, language] of Object.entries({ nl, fr, de })) {
      for (const [key, text] of Object.entries(texts(language))) {
        expect(placeholders(text), `${name} ${key}`).toEqual(placeholders(english[key] ?? ''))
        expect(text.split('|').length, `${name} ${key}: plural bar`).toBe((english[key] ?? '').split('|').length)
        expect(text.includes('@'), `${name} ${key}: a bare @ is a link in vue-i18n`).toBe(false)
      }
    }
  })

  it('every text the code asks for exists (a bare key on a screen is a bug)', () => {
    const used = new Set<string>()
    for (const file of sources(join(process.cwd(), 'src'))) {
      const text = readFileSync(file, 'utf8')
      for (const match of text.matchAll(/\b(?:t|te)\(\s*(['"`])([^'"`]+)\1/g)) {
        const key = match[2]!
        // A key with ${...} is built at run time: check that its start exists as a group
        if (key.includes('${')) {
          const start = key.split('${')[0]!.replace(/\.$/, '')
          if (start) used.add(`${start}.*`)
        } else used.add(key)
      }
    }
    const missing = [...used].filter(key =>
      key.endsWith('.*')
        ? ![...nlPaths].some(path => path.startsWith(`${key.slice(0, -2)}.`))
        : !nlPaths.has(key) && ![...nlPaths].some(path => path.startsWith(`${key}.`)),
    )
    expect(missing).toEqual([])
  })
})
