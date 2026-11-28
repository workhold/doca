import type { DocaWireError, WireResult } from './types.js'

export function ok<T>(value: T): WireResult<T> {
  return { ok: true, value }
}

export function err(error: DocaWireError): WireResult<never> {
  return { ok: false, error }
}
