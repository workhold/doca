import { describe, expect, it } from 'vitest'
import { normalizeServerUrl, validateConfig, DEFAULT_CONFIG, ConfigSchema } from '../src/config.js'

describe('normalizeServerUrl', () => {
  it('adds the https scheme and strips the trailing slash', () => {
    expect(normalizeServerUrl('doca.example.com')).toEqual({ ok: true, url: 'https://doca.example.com' })
    expect(normalizeServerUrl('https://doca.example.com/')).toEqual({ ok: true, url: 'https://doca.example.com' })
    expect(normalizeServerUrl('  https://doca.example.com/base/  ')).toEqual({ ok: true, url: 'https://doca.example.com/base' })
  })

  it('allows http only for loopback', () => {
    expect(normalizeServerUrl('http://localhost:3000')).toEqual({ ok: true, url: 'http://localhost:3000' })
    expect(normalizeServerUrl('http://127.0.0.1:8080/')).toEqual({ ok: true, url: 'http://127.0.0.1:8080' })
    expect(normalizeServerUrl('http://[::1]:8080')).toEqual({ ok: true, url: 'http://[::1]:8080' })
    expect(normalizeServerUrl('http://doca.example.com').ok).toBe(false)
  })

  it('rejects empty and unparseable input', () => {
    expect(normalizeServerUrl('   ').ok).toBe(false)
    expect(normalizeServerUrl('not a url\\').ok).toBe(false)
  })
})

describe('validateConfig', () => {
  it('fills defaults for an empty partial', () => {
    const result = validateConfig({})
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.config).toEqual(DEFAULT_CONFIG)
    }
  })

  it('normalizes the server URL in place', () => {
    const result = validateConfig({ serverUrl: 'doca.example.com' })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.config.serverUrl).toBe('https://doca.example.com')
  })

  it('rejects bad field values', () => {
    expect(validateConfig({ serverName: 'has space' }).ok).toBe(false)
    expect(validateConfig({ tokenRef: 'a b' }).ok).toBe(false)
    expect(validateConfig({ userId: 'not-a-uuid' }).ok).toBe(false)
    // @ts-expect-error an unknown mode is deliberately outside the type: a profile row reaches the validator untyped
    expect(validateConfig({ confirmation: 'sometimes' }).ok).toBe(false)
    expect(validateConfig({ toolCallTimeoutMs: 500 }).ok).toBe(false)
    expect(validateConfig({ toolCallTimeoutMs: 1e12 }).ok).toBe(false)
    expect(validateConfig({ downloadDir: '../escape' }).ok).toBe(false)
    expect(validateConfig({ downloadDir: '/absolute' }).ok).toBe(false)
    expect(validateConfig({ serverUrl: 'http://public.example.com' }).ok).toBe(false)
  })

  it('accepts only Harness credential-reference grammar for tokenRef', () => {
    for (const ref of ['DOCA_MCP_TOKEN', 'DOCA_MCP_SITE_0123456789abcdef0123456789abcdef_a1b2c3d4e5f60718', '_private', 'A1_b2']) {
      expect(validateConfig({ tokenRef: ref }).ok, ref).toBe(true)
    }
    for (const ref of ['my-doca.token', '-abc', '1abc', 'a b', 'a/b', '', 'DOCA-MCP']) {
      expect(validateConfig({ tokenRef: ref }).ok, ref).toBe(false)
    }
  })

  it('rejects a home-prefixed download directory', () => {
    expect(validateConfig({ downloadDir: '~/downloads' }).ok).toBe(false)
    expect(validateConfig({ downloadDir: 'doca-downloads' }).ok).toBe(true)
    expect(validateConfig({ downloadDir: './doca-downloads' }).ok).toBe(true)
    expect(validateConfig({ downloadDir: '' }).ok).toBe(true)
  })

  it('rejects a Windows-rooted download directory up front instead of as a path outside the workspace later', () => {
    // A POSIX host would accept these as odd file names and only refuse them at the first download.
    for (const dir of ['C:\\Users\\someone\\downloads', 'C:/downloads', 'C:downloads', '\\\\share\\downloads', '\\downloads']) {
      const result = validateConfig({ downloadDir: dir })
      expect(result.ok, dir).toBe(false)
      if (!result.ok) expect(result.reason, dir).toContain('downloadDir')
    }
    // Separators inside a relative directory stay the user's business.
    expect(validateConfig({ downloadDir: 'doca\\downloads' }).ok).toBe(true)
    expect(validateConfig({ downloadDir: '.doca' }).ok).toBe(true)
  })

  it('accepts an empty userId as personal service', () => {
    expect(validateConfig({ userId: '' }).ok).toBe(true)
  })
})

describe('ConfigSchema', () => {
  it('fills the same defaults as validateConfig', () => {
    const config = ConfigSchema({})
    expect(config).toEqual({ ...DEFAULT_CONFIG, userId: '' })
  })

  it('mirrors every validateConfig constraint', () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ tokenRef: 'my-doca.token' }, 'tokenRef'],
      [{ tokenRef: 'DOCA-MCP' }, 'tokenRef'],
      [{ serverName: 'has space' }, 'serverName'],
      [{ userId: 'not-a-uuid' }, 'userId'],
      [{ toolCallTimeoutMs: 500 }, 'toolCallTimeoutMs'],
      [{ toolCallTimeoutMs: 1500.5 }, 'toolCallTimeoutMs'],
      [{ toolCallTimeoutMs: 1e12 }, 'toolCallTimeoutMs'],
      [{ downloadDir: '../escape' }, 'downloadDir'],
      [{ downloadDir: '/absolute' }, 'downloadDir'],
      [{ downloadDir: '~/downloads' }, 'downloadDir'],
      [{ downloadDir: 'C:\\downloads' }, 'downloadDir'],
      [{ downloadDir: '\\\\share\\downloads' }, 'downloadDir'],
    ]
    for (const [input, field] of cases) {
      expect(() => ConfigSchema(input), `${field}: ${JSON.stringify(input[field])}`).toThrow()
    }
    const valid = ConfigSchema({ tokenRef: 'DOCA_MCP_TOKEN', toolCallTimeoutMs: 1500, userId: '', downloadDir: './doca-downloads' })
    expect(valid.toolCallTimeoutMs).toBe(1500)
    expect(ConfigSchema({ downloadDir: '.doca' }).downloadDir).toBe('.doca')
    expect(ConfigSchema({ userId: '123e4567-e89b-12d3-a456-426614174000' }).userId).toBe('123e4567-e89b-12d3-a456-426614174000')
    // A row the schema accepts also loads through validateConfig.
    expect(validateConfig(ConfigSchema({})).ok).toBe(true)
  })

  it('describes every field in English', () => {
    const fields = Object.entries(ConfigSchema.dict ?? {})
    expect(fields.length).toBeGreaterThan(0)
    for (const [field, node] of fields) {
      const description = node.meta.description
      expect(typeof description, field).toBe('string')
      expect(description, field).not.toMatch(/\p{Script=Han}/u)
    }
  })

  it('says in the confirmation description what none still confirms', () => {
    // The gate confirms access, external and unknown in every mode. A description that
    // calls none "no confirmation" promises a silence the plugin does not keep.
    const description = String(ConfigSchema.dict?.confirmation?.meta.description)
    expect(description).toMatch(/none/)
    expect(description).not.toMatch(/none \(no confirmation\)/)
    for (const word of ['access', 'HTTP', 'unknown']) expect(description).toContain(word)
  })

  it('offers no setting that nothing reads', () => {
    // interfaceEnabled and showGuideEntry were declared from the first commit and never
    // read: switching them off changed nothing, so they only misled the reader.
    for (const field of ['interfaceEnabled', 'showGuideEntry']) {
      expect(ConfigSchema.dict && field in ConfigSchema.dict, field).toBe(false)
      expect(field in DEFAULT_CONFIG, field).toBe(false)
    }
    // A profile row that still carries them keeps loading: an undeclared key is kept as it is.
    const row = ConfigSchema({ serverUrl: 'https://doca.example.test', interfaceEnabled: false, showGuideEntry: false })
    expect(row.serverUrl).toBe('https://doca.example.test')
    expect(validateConfig(row).ok).toBe(true)
  })
})
