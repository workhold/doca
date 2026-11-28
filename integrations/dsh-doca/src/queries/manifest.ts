import { z } from 'zod'
import type { InvocationDescriptor } from '@deepseek-ai/dsh-typert-protocol'

/** Registry-side contribution shape (lives in @deepseek-ai/dsh-typert-registry upstream). */
interface TypertContribution {
  package: string
  face: 'host'
  schemas: readonly { name: string; create: () => z.ZodType }[]
  model: {
    services: readonly { key: string; exportName: string; summary?: string; members: readonly { kind: 'method'; name: string; signature: string }[]; types: readonly unknown[] }[]
    events: readonly unknown[]
    objects: readonly unknown[]
  }
  invocations: readonly InvocationDescriptor[]
}

/**
 * Hand-written strict manifest for the `doca` remote namespace — the
 * generator-free path chosen in design/LLD 3.10 (probe: the generator's
 * workspace layout conflicts with living inside the doca repo; five methods
 * are cheaper to author than the machinery). Shapes mirror what
 * packages/typert/generator emits and packages/typert/loader validates in
 * DSH 0.2.2-rc.2; the runtime probe (LLD 9.2) confirms registration.
 *
 * Everything is plain JSON: envelopes {ok,value}/{ok,error} with permissive
 * result payloads, so Doca data never trips client-side validation.
 */

const PACKAGE = '@smartdoca/dsh-doca'

/** One strict codec: loader requires a string typeSymbol and a create() factory. */
function codec(typeSymbol: string, create: () => z.ZodType, description?: string) {
  return {
    mode: 'strict' as const,
    typeSymbol,
    ...(description !== undefined ? { description } : {}),
    create,
  }
}

const envelope = (valueName: string) =>
  codec(
    `${PACKAGE}#${valueName}`,
    () =>
      z.union([
        z.object({ ok: z.literal(true), value: z.unknown() }),
        z.object({ ok: z.literal(false), error: z.object({ code: z.string(), message: z.string() }) }),
      ]),
    'UiOutcome envelope',
  )

const queryCodec = codec(`${PACKAGE}#Query`, () => z.object({ query: z.string().min(1).max(500) }), 'Search query')
const resourceIdCodec = codec(`${PACKAGE}#ResourceId`, () => z.object({ resourceId: z.string().min(1) }), 'Resource id')
const signInInput = () => z.strictObject({
  serverUrl: z.string().trim().min(1).max(2048),
  login: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(1024),
})
const signInCodec = codec(`${PACKAGE}#SignIn`, signInInput, 'Connection login')
const sessionCodec = codec(`${PACKAGE}#Session`, () => z.strictObject({ sessionId: z.string().min(1).max(256) }), 'Harness session')
const emptyArgs = () => z.strictObject({})
const identityIdArgs = () => z.strictObject({ id: z.string().min(1) })
const identitySaveInput = () => z.strictObject({
  name: z.string().max(80).optional(),
  serverUrl: z.string().min(1).max(2048),
  username: z.string().max(254).default(''),
  password: z.string().max(1024).optional(),
})
const identityInfoArgs = () => z.strictObject({ id: z.string().min(1).optional() })

function direct(name: string, parameters: InvocationDescriptor['parameters'], result: InvocationDescriptor['result']): InvocationDescriptor {
  return {
    id: `${PACKAGE}#doca/${name}`,
    service: 'doca',
    namespace: 'doca',
    method: name,
    invocation: { kind: 'direct' },
    parameters,
    result,
    // The trailing AbortSignal is declared, not part of wire args.
    cancellation: { parameter: 'signal' },
  }
}

const invocations: InvocationDescriptor[] = [
  direct('status', [], envelope('ConnectionState')),
  direct('refresh', [], envelope('ConnectionState')),
  direct(
    'search',
    [{ name: 'args', wire: 'args', source: 'json', codec: queryCodec }],
    envelope('SearchPage'),
  ),
  direct(
    'document',
    [{ name: 'args', wire: 'args', source: 'json', codec: resourceIdCodec }],
    envelope('DocumentView'),
  ),
  direct(
    'canvasImage',
    [{ name: 'args', wire: 'args', source: 'json', codec: resourceIdCodec }],
    envelope('ImageContent'),
  ),
  direct('ledger', [{ name: 'args', wire: 'args', source: 'json', codec: sessionCodec }], envelope('LedgerEntries')),
  direct(
    'signIn',
    [{ name: 'args', wire: 'args', source: 'json', codec: signInCodec }],
    envelope('SignIn'),
  ),
  direct('identitiesList', [], envelope('IdentityState')),
  direct(
    'identitiesSave',
    [{ name: 'args', wire: 'args', source: 'json', codec: codec(`${PACKAGE}#IdentitySave`, identitySaveInput, 'Identity upsert') }],
    envelope('IdentityState'),
  ),
  direct(
    'identitiesRemove',
    [{ name: 'args', wire: 'args', source: 'json', codec: codec(`${PACKAGE}#IdentityRemove`, identityIdArgs, 'Identity removal') }],
    envelope('IdentityState'),
  ),
  direct(
    'identitiesSelect',
    [{ name: 'args', wire: 'args', source: 'json', codec: codec(`${PACKAGE}#IdentitySelect`, identityIdArgs, 'Identity selection') }],
    envelope('SignIn'),
  ),
  direct(
    'websiteLoginInfo',
    [{ name: 'args', wire: 'args', source: 'json', codec: codec(`${PACKAGE}#WebLoginInfo`, identityInfoArgs, 'Website login info') }],
    envelope('WebLogin'),
  ),
]

export function buildManifest(): TypertContribution {
  return {
    package: PACKAGE,
    face: 'host',
    schemas: [
      { name: 'Query', create: () => z.object({ query: z.string() }) },
      { name: 'ResourceId', create: () => z.object({ resourceId: z.string() }) },
      { name: 'SignIn', create: signInInput },
      { name: 'Outcome', create: () => z.object({ ok: z.boolean() }) },
      { name: 'IdentitySave', create: identitySaveInput },
      { name: 'IdentityRemove', create: identityIdArgs },
      { name: 'IdentitySelect', create: identityIdArgs },
      { name: 'WebLoginInfo', create: identityInfoArgs },
    ],
    model: {
      services: [
        {
          key: 'doca',
          exportName: 'DocaQueriesService',
          summary: 'Doca reading and search for the DSH UI.',
          members: invocations.map((invocation) => ({
            kind: 'method' as const,
            name: invocation.method,
            signature: `${invocation.method}(...): Promise<UiOutcome<unknown>>`,
          })),
          types: [],
        },
      ],
      events: [],
      objects: [],
    },
    invocations,
  }
}
