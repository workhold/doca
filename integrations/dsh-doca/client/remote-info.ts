import { z } from 'zod'
import { createTypertRemoteInfo } from '@deepseek-ai/dsh-typert-protocol'
import type { TypertRemoteSpec } from '@deepseek-ai/dsh-typert-protocol'

/**
 * Client-side twin of src/queries/manifest.ts: the same five endpoints as a
 * TypertRemoteSpec, mounted by client/index.ts via ctx.remote.$mount(this).
 * Inlined into lib/client.js by build.mjs — the browser module table cannot
 * resolve a `<pkg>/remote` require (design/probes, critic gap 6).
 */

const PACKAGE = '@smartdoca/dsh-doca'

function strict(typeSymbol: string, create: () => z.ZodType, description?: string) {
  return { mode: 'strict' as const, typeSymbol, ...(description !== undefined ? { description } : {}), create }
}

const envelope = (name: string) => strict(`${PACKAGE}#c-${name}`, () =>
  z.union([
    z.object({ ok: z.literal(true), value: z.unknown() }),
    z.object({ ok: z.literal(false), error: z.object({ code: z.string(), message: z.string() }) }),
  ]))

const queryCodec = strict(`${PACKAGE}#c-Query`, () => z.object({ query: z.string() }))
const resourceIdCodec = strict(`${PACKAGE}#c-ResourceId`, () => z.object({ resourceId: z.string() }))
const signInCodec = strict(`${PACKAGE}#c-SignIn`, () => z.strictObject({
  serverUrl: z.string().trim().min(1).max(2048),
  login: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(1024),
}))
const sessionCodec = strict(`${PACKAGE}#c-Session`, () => z.strictObject({ sessionId: z.string().min(1).max(256) }))
const emptyArgsCodec = strict(`${PACKAGE}#c-EmptyArgs`, () => z.strictObject({}))
const identityIdCodec = strict(`${PACKAGE}#c-IdentityId`, () => z.strictObject({ id: z.string().min(1) }))
const identitySaveCodec = strict(`${PACKAGE}#c-IdentitySave`, () => z.strictObject({
  name: z.string().max(80).optional(),
  serverUrl: z.string().min(1).max(2048),
  username: z.string().max(254).default(''),
  password: z.string().max(1024).optional(),
}))
const identityInfoCodec = strict(`${PACKAGE}#c-WebLoginInfo`, () => z.strictObject({ id: z.string().min(1).optional() }))

const spec: TypertRemoteSpec = {
  package: PACKAGE,
  methods: {
    'doca/status': {
      service: 'doca',
      invocation: { kind: 'direct' },
      cancellation: { parameter: 'signal' },
      parameters: [],
      result: envelope('ConnectionState'),
    },
    'doca/refresh': {
      service: 'doca',
      invocation: { kind: 'direct' },
      cancellation: { parameter: 'signal' },
      parameters: [],
      result: envelope('ConnectionState'),
    },
    'doca/search': {
      service: 'doca',
      invocation: { kind: 'direct' },
      cancellation: { parameter: 'signal' },
      parameters: [{ name: 'args', wire: 'args', source: 'json', codec: queryCodec, strictCodec: queryCodec }],
      result: envelope('SearchPage'),
    },
    'doca/document': {
      service: 'doca',
      invocation: { kind: 'direct' },
      cancellation: { parameter: 'signal' },
      parameters: [{ name: 'args', wire: 'args', source: 'json', codec: resourceIdCodec, strictCodec: resourceIdCodec }],
      result: envelope('DocumentView'),
    },
    'doca/canvasImage': {
      service: 'doca',
      invocation: { kind: 'direct' },
      cancellation: { parameter: 'signal' },
      parameters: [{ name: 'args', wire: 'args', source: 'json', codec: resourceIdCodec, strictCodec: resourceIdCodec }],
      result: envelope('ImageContent'),
    },
    'doca/ledger': {
      service: 'doca',
      invocation: { kind: 'direct' },
      cancellation: { parameter: 'signal' },
      parameters: [{ name: 'args', wire: 'args', source: 'json', codec: sessionCodec, strictCodec: sessionCodec }],
      result: envelope('LedgerEntries'),
    },
    'doca/signIn': {
      service: 'doca',
      invocation: { kind: 'direct' },
      cancellation: { parameter: 'signal' },
      parameters: [{ name: 'args', wire: 'args', source: 'json', codec: signInCodec, strictCodec: signInCodec }],
      result: envelope('SignIn'),
    },
    'doca/identitiesList': {
      service: 'doca',
      invocation: { kind: 'direct' },
      cancellation: { parameter: 'signal' },
      parameters: [],
      result: envelope('IdentityState'),
    },
    'doca/identitiesSave': {
      service: 'doca',
      invocation: { kind: 'direct' },
      cancellation: { parameter: 'signal' },
      parameters: [{ name: 'args', wire: 'args', source: 'json', codec: identitySaveCodec, strictCodec: identitySaveCodec }],
      result: envelope('IdentityState'),
    },
    'doca/identitiesRemove': {
      service: 'doca',
      invocation: { kind: 'direct' },
      cancellation: { parameter: 'signal' },
      parameters: [{ name: 'args', wire: 'args', source: 'json', codec: identityIdCodec, strictCodec: identityIdCodec }],
      result: envelope('IdentityState'),
    },
    'doca/identitiesSelect': {
      service: 'doca',
      invocation: { kind: 'direct' },
      cancellation: { parameter: 'signal' },
      parameters: [{ name: 'args', wire: 'args', source: 'json', codec: identityIdCodec, strictCodec: identityIdCodec }],
      result: envelope('SignIn'),
    },
    'doca/websiteLoginInfo': {
      service: 'doca',
      invocation: { kind: 'direct' },
      cancellation: { parameter: 'signal' },
      parameters: [{ name: 'args', wire: 'args', source: 'json', codec: identityInfoCodec, strictCodec: identityInfoCodec }],
      result: envelope('WebLogin'),
    },
  },
}

/** Mounted by client/index.ts; gives ctx.remote.doca.{status,search,document,canvasImage,ledger}. */
export const docaRemoteInfo = createTypertRemoteInfo(spec, z)
