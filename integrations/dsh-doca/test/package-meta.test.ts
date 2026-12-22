import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * DSH reads a plugin's title and description without activating it: the Plugin Manager
 * and Settings resolve `<package>/locale/en.json` (then every sibling language file)
 * and `<package>/package.json` through the package's `exports` field
 * (`packages/boot/app-boot/src/package-meta.ts`, `readPluginMeta`). A resource that is
 * not exported fails with ERR_PACKAGE_PATH_NOT_EXPORTED, and the host shows the bare
 * specifier as the title with no description. The same resolution is replayed here
 * from inside the package, which Node lets self-reference by name only through
 * `exports`, so the guard fails the moment an entry is dropped.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  name: string
  exports: Record<string, string>
  files: string[]
  repository: unknown
  engines: { dsh: string }
}
const resolveLikeHost = createRequire(join(root, 'package.json'))

it('admits only the exact DSH release exercised by the gateway and the plugin protocol', () => {
  // DSH includes prereleases in ranges. Even "<0.3.0" admitted the incompatible 0.3.0-rc.4.
  const target = resolveLikeHost('@deepseek-ai/dsh-api-gateway/package.json').version
  expect(manifest.engines.dsh).toBe(target)
  expect(resolveLikeHost('@deepseek-ai/dsh-typert-protocol/package.json').version).toBe(target)
  expect(resolveLikeHost('@deepseek-ai/dsh-typert-registry/package.json').version).toBe(target)
})

const languageFiles = readdirSync(join(root, 'locale')).filter(file => file.endsWith('.json'))

/** Whether an npm `files` entry would carry `file` into the packed plugin. */
const packed = (file: string): boolean => manifest.files.some(entry => {
  if (entry.endsWith('/*.json')) return file.startsWith(entry.slice(0, -'*'.length))
  return entry === file || file.startsWith(`${entry}/`)
})

describe('plugin display metadata', () => {
  it('exports every locale file under the name the host resolves it by', () => {
    expect(languageFiles).toContain('en.json')
    for (const file of languageFiles) {
      const resolved = resolveLikeHost.resolve(`${manifest.name}/locale/${file}`)
      expect(resolved).toBe(join(root, 'locale', file))
    }
  })

  it('exports package.json for the host description fallback', () => {
    expect(resolveLikeHost.resolve(`${manifest.name}/package.json`)).toBe(join(root, 'package.json'))
  })

  it('packs the locale files, so an installed plugin carries what exports point at', () => {
    for (const file of languageFiles) expect(packed(`locale/${file}`)).toBe(true)
  })

  it('names the discovery entry with a title and a description the host accepts', () => {
    const english = JSON.parse(readFileSync(join(root, 'locale', 'en.json'), 'utf8')) as {
      meta: { title?: unknown; description?: unknown }
    }
    expect(typeof english.meta?.title).toBe('string')
    expect((english.meta?.title as string).trim()).not.toBe('')
    expect(typeof english.meta?.description).toBe('string')
    expect((english.meta?.description as string).trim()).not.toBe('')
  })
})

/**
 * The release workflow publishes a stable version to npm through trusted publishing.
 * npm accepts a publish from GitHub Actions only when the package's `repository.url`
 * is the repository of the configured publisher, and it does not check that when the
 * publisher is saved, so a missing or renamed field surfaces only at the next release.
 */
describe('plugin publish metadata', () => {
  it('names the repository the trusted publisher is configured for', () => {
    expect(manifest.repository).toEqual({
      type: 'git',
      url: 'git+https://github.com/workhold/doca.git',
      directory: 'integrations/dsh-doca',
    })
  })
})
