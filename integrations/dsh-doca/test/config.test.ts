import { describe, expect, it } from 'vitest'
import { normalizeServerUrl, validateConfig, DEFAULT_CONFIG } from '../src/config.ts'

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
    expect(validateConfig({ confirmation: 'sometimes' }).ok).toBe(false)
    expect(validateConfig({ toolCallTimeoutMs: 500 }).ok).toBe(false)
    expect(validateConfig({ toolCallTimeoutMs: 1e12 }).ok).toBe(false)
    expect(validateConfig({ downloadDir: '../escape' }).ok).toBe(false)
    expect(validateConfig({ downloadDir: '/absolute' }).ok).toBe(false)
    expect(validateConfig({ serverUrl: 'http://public.example.com' }).ok).toBe(false)
  })

  it('accepts an empty userId as personal service', () => {
    expect(validateConfig({ userId: '' }).ok).toBe(true)
  })
})
