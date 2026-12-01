import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { pluginEntryName, renderLensPatch } from '../bin/plugin-entry.js'

const driveLetter = /^[A-Za-z]:[\\/]/

describe('cordis patch plugin entry', () => {
  it('builds a file URL the ESM loader accepts, including paths with spaces or quotes', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lens-entry-'))
    const entry = join(root, "o'brien dir", 'index.mjs')
    mkdirSync(dirname(entry), { recursive: true })
    writeFileSync(entry, 'export const ok = true\n')

    try {
      const name = pluginEntryName(entry)
      expect(name).toBe(pathToFileURL(entry).href)
      expect(new URL(name).protocol).toBe('file:')
      expect(driveLetter.test(name)).toBe(false)
      expect(fileURLToPath(name)).toBe(entry)

      const imported = await import(name)
      expect(imported.ok).toBe(true)

      const patch = renderLensPatch(entry)
      expect(patch).toContain(`name: ${JSON.stringify(name)}`)
      expect(patch).toContain('id: tool-lens')
      expect(patch).toContain('maxDepth: 3')
      const written = patch.match(/name: (".*")/)?.[1]
      expect(written && JSON.parse(written)).toBe(name)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it.skipIf(process.platform !== 'win32')('turns a Windows drive path into a file URL with a file: scheme', () => {
    const entry = 'C:\\Users\\Naught\\AppData\\Local\\npm-cache\\_npx\\pkg\\lib\\index.mjs'
    const name = pluginEntryName(entry)
    expect(name).toBe('file:///C:/Users/Naught/AppData/Local/npm-cache/_npx/pkg/lib/index.mjs')
    expect(new URL(name).protocol).toBe('file:')
  })

  it('both launchers write the patch through renderLensPatch', () => {
    for (const bin of ['dsh-tool-lens.js', 'dsh-lens.js']) {
      const source = readFileSync(new URL(`../bin/${bin}`, import.meta.url), 'utf8')
      expect(source).toContain("from './plugin-entry.js'")
      expect(source).toContain("renderLensPatch(join(pkgRoot, 'lib', 'index.mjs'))")
    }
  })
})
