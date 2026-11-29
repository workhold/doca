/**
 * Addresses of a Doca site, shared by the client entry and the surfaces. Pure
 * functions over the URL type, so they run in tests without a renderer.
 */

/** Read by the site in the hash of a link that DSH opened. The marker names the display
 * as the pair of source and layout: the layout value keeps the tab in the narrow layout,
 * and the source stays part of the marker so the site may present sources differently. */
const NARROW_LAYOUT_MARKER = '?from=dsh&layout=compact'

/**
 * The address of a page of `site`: the compact document list, or one document when
 * `resourceId` is given. With `narrow` (the default) the address carries the marker
 * of the layout DSH is meant to show. The marker travels in the hash, so the site's
 * own path is left alone and nothing in the address can carry credentials.
 * `undefined` for anything that is not a plain http(s) site address.
 */
export function websiteUrl(site: string, resourceId?: string, narrow = true): string | undefined {
  if (!site) return undefined
  try {
    const url = new URL(site)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
    if (url.username || url.password || url.search) return undefined
    if (!url.pathname.endsWith('/')) url.pathname += '/'
    url.hash = resourceId === undefined
      ? `/documents${narrow ? NARROW_LAYOUT_MARKER : ''}`
      : `/r/${encodeURIComponent(resourceId)}${narrow ? NARROW_LAYOUT_MARKER : ''}`
    return url.href
  } catch { return undefined }
}

/**
 * The address with the narrow-layout marker added, for handing a page to a surface
 * whose webview starts without the tab's memory. The marker only rides on the hash,
 * so an address that already names a layout is returned unchanged.
 */
export function withNarrowMarker(site: string, url: string): string {
  if (!isSiteAddress(site, url)) return url
  try {
    const parsed = new URL(url)
    const hash = parsed.hash || '#/'
    const query = hash.includes('?') ? new URLSearchParams(hash.slice(hash.indexOf('?') + 1)) : new URLSearchParams()
    if (query.has('layout')) return url
    query.set('from', 'dsh')
    query.set('layout', 'compact')
    parsed.hash = (hash.split('?')[0] || '#/') + '?' + query.toString()
    return parsed.href
  } catch { return url }
}

/**
 * Identity of a site for safety checks: origin plus deployment path, so two
 * deployments under one origin (/a, /b) are different sites. '' for anything that
 * is not an http(s) address.
 */
export function siteKeyOf(address: string | undefined): string {
  if (!address) return ''
  try {
    const url = new URL(address)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return ''
    return url.origin + (url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`)
  } catch { return '' }
}

/** True when `address` is a page of the site `site` names. */
export function isSiteAddress(site: string | undefined, address: string | undefined): boolean {
  const key = siteKeyOf(site)
  return key !== '' && siteKeyOf(address).startsWith(key)
}

/**
 * True when `address` is a document page of a Doca site: the hash routes `#/r/<id>`
 * and, for a member deployment, `#/m/r/<id>`.
 */
export function isDocumentRoute(address: string | undefined): boolean {
  if (address === undefined) return false
  try { return /^#\/(?:m\/)?r\/.[^/?#]*/u.test(new URL(address).hash) } catch { return false }
}

/**
 * True when `address` is one of the site's own hash routes (`#/…`). The embedded
 * guest has no back control, so these are the only pages it takes over from an
 * open request; anything else the site opens (an inline attachment, the bare
 * root) goes to a Browser tab, which has one and shares the session.
 */
export function isSiteRoute(site: string | undefined, address: string | undefined): boolean {
  if (address === undefined || !isSiteAddress(site, address)) return false
  try { return new URL(address).hash.startsWith('#/') } catch { return false }
}
