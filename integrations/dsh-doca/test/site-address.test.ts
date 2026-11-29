import { describe, expect, it } from 'vitest'
import { isDocumentRoute, isSiteAddress, isSiteRoute, siteKeyOf, websiteUrl } from '../client/site-address.js'

describe('site addresses', () => {
  it('builds the narrow-layout list and document addresses with the marker in the hash', () => {
    expect(websiteUrl('https://docs.example.com')).toBe('https://docs.example.com/#/documents?from=dsh&layout=compact')
    expect(websiteUrl('http://127.0.0.1:39130', '11111111-2222-4333-8444-555555555555')).toBe(
      'http://127.0.0.1:39130/#/r/11111111-2222-4333-8444-555555555555?from=dsh&layout=compact',
    )
    // A deployment under a path keeps its path.
    expect(websiteUrl('https://host.example/doca/')).toBe('https://host.example/doca/#/documents?from=dsh&layout=compact')
    // Without the marker: the address for everywhere but a DSH surface.
    expect(websiteUrl('https://docs.example.com', undefined, false)).toBe('https://docs.example.com/#/documents')
    expect(websiteUrl('http://127.0.0.1:39130', 'abc', false)).toBe('http://127.0.0.1:39130/#/r/abc')
  })

  it('refuses addresses that are not a plain http(s) site', () => {
    expect(websiteUrl('')).toBeUndefined()
    expect(websiteUrl('ftp://docs.example.com')).toBeUndefined()
    expect(websiteUrl('javascript:alert(1)')).toBeUndefined()
    expect(websiteUrl('not a url')).toBeUndefined()
    // Credentials or a query in the address never end up in a page URL.
    expect(websiteUrl('https://user:secret@docs.example.com')).toBeUndefined()
    expect(websiteUrl('https://docs.example.com/?token=abc')).toBeUndefined()
  })

  it('tells a site page from another site, including two deployments under one origin', () => {
    const site = 'https://host.example/doca'
    expect(isSiteAddress(site, 'https://host.example/doca/#/r/abc')).toBe(true)
    expect(isSiteAddress(site, 'https://host.example/doca/index.html#/documents')).toBe(true)
    expect(isSiteAddress(site, 'https://host.example/doca-other/#/documents')).toBe(false)
    expect(isSiteAddress(site, 'https://other.example/doca/#/documents')).toBe(false)
    expect(isSiteAddress(site, 'about:blank#lease')).toBe(false)
    expect(isSiteAddress('https://host.example', 'https://host.example:8443/#/documents')).toBe(false)
  })

  it('yields no site key for unusable addresses', () => {
    expect(siteKeyOf(undefined)).toBe('')
    expect(siteKeyOf('')).toBe('')
    expect(siteKeyOf('chrome-error://chromewebdata/')).toBe('')
    expect(isSiteAddress('', 'https://host.example')).toBe(false)
  })

  it('tells document pages from the other pages of a site', () => {
    expect(isDocumentRoute('https://host.example/doca/#/r/11111111-2222-4333-8444-555555555555?from=dsh&layout=compact')).toBe(true)
    expect(isDocumentRoute('https://host.example/#/m/r/abc')).toBe(true)
    expect(isDocumentRoute('https://host.example/#/home')).toBe(false)
    expect(isDocumentRoute('https://host.example/#/documents')).toBe(false)
    expect(isDocumentRoute('https://host.example/doca/')).toBe(false)
    expect(isDocumentRoute(undefined)).toBe(false)
  })

  it('tells the site\'s own hash routes from other pages of the site', () => {
    const site = 'https://host.example/doca'
    expect(isSiteRoute(site, 'https://host.example/doca/#/r/abc?from=dsh&layout=compact')).toBe(true)
    expect(isSiteRoute(site, 'https://host.example/doca/index.html#/documents')).toBe(true)
    // Not a route: the bare root, an inline attachment, another site's route, nothing.
    expect(isSiteRoute(site, 'https://host.example/doca/')).toBe(false)
    expect(isSiteRoute(site, 'https://host.example/doca/#home')).toBe(false)
    expect(isSiteRoute(site, 'https://host.example/api/v1/assets/abc/content')).toBe(false)
    expect(isSiteRoute(site, 'https://other.example/doca/#/r/abc')).toBe(false)
    expect(isSiteRoute(site, 'about:blank#lease')).toBe(false)
    expect(isSiteRoute(site, undefined)).toBe(false)
    expect(isSiteRoute(undefined, 'https://host.example/doca/#/r/abc')).toBe(false)
  })
})
