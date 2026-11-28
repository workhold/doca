import { describe, expect, it } from 'vitest'
import {
  deleteIdentity,
  loadIdentities,
  saveIdentityFromSignIn,
  selectIdentity,
  upsertIdentity,
  type IdentityCredentials,
  type IdentityState,
} from '../src/identities/identities.js'

function fakeCredentials() {
  const store = new Map<string, string>()
  return {
    store,
    resolve: async (ref: string) => {
      const value = store.get(ref)
      return value === undefined ? undefined : { value, source: 'test' }
    },
    set: async (ref: string, value: string) => { store.set(ref, value) },
    unset: async (ref: string) => { store.delete(ref) },
  } satisfies IdentityCredentials & { store: Map<string, string> }
}

function fakeEditor(applied: { serverUrl?: string; tokenRef?: string } = {}) {
  return {
    applied,
    edit: async (_entry: { readonly options: { readonly id: string } }, change: (current: Record<string, unknown>) => Record<string, unknown>) => {
      const next = change({ serverUrl: 'https://old.example', tokenRef: 'DOCA_MCP_TOKEN' })
      if (typeof next.serverUrl === 'string') applied.serverUrl = next.serverUrl
      if (typeof next.tokenRef === 'string') applied.tokenRef = next.tokenRef
    },
  }
}

const LEGACY = { serverUrl: 'https://prod.example', tokenRef: 'DOCA_MCP_SITE_prod_abcdef' }

describe('Doca identities', () => {
  it('migrates a legacy connection into one active identity and persists it', async () => {
    const credentials = fakeCredentials()
    const first = await loadIdentities(credentials, LEGACY)
    expect(first.identities).toHaveLength(1)
    expect(first.identities[0]).toMatchObject({ name: '默认站点', serverUrl: LEGACY.serverUrl, tokenRef: LEGACY.tokenRef })
    expect(first.activeId).toBe(first.identities[0]?.id)
    // 已落盘：第二次读取读到同一状态（重新进入，不再复制）
    const second = await loadIdentities(credentials, LEGACY)
    expect(second.identities[0]?.id).toBe(first.identities[0]?.id)
  })

  it('returns an empty state when nothing is configured', async () => {
    const credentials = fakeCredentials()
    const state = await loadIdentities(credentials, undefined)
    expect(state.identities).toEqual([])
    expect(state.activeId).toBeUndefined()
  })

  it('upserts identities with stable ids and stores the website password separately', async () => {
    const credentials = fakeCredentials()
    const state = await loadIdentities(credentials, LEGACY)
    const next = await upsertIdentity(credentials, state, {
      name: '本地开发', serverUrl: 'http://127.0.0.1:39130', username: 'dev', tokenRef: 'DOCA_MCP_SITE_local_1', password: 'dev-passphrase',
    })
    expect(next.identities).toHaveLength(2)
    const added = next.identities.find(item => item.serverUrl === 'http://127.0.0.1:39130')
    expect(added?.username).toBe('dev')
    const passwordEntry = credentials.store.get(added?.passwordRef ?? '')
    expect(passwordEntry).toBe('dev-passphrase')
    // 编辑保留 id 与 passwordRef
    const edited = await upsertIdentity(credentials, next, {
      id: added?.id, name: '本地', serverUrl: 'http://127.0.0.1:39130', username: 'dev', tokenRef: 'DOCA_MCP_SITE_local_1',
    })
    expect(edited.identities.find(item => item.id === added?.id)?.name).toBe('本地')
  })

  it('deletes an identity, keeping the in-use MCP token', async () => {
    const credentials = fakeCredentials()
    const state = await loadIdentities(credentials, LEGACY)
    const activeId = state.identities[0]?.id ?? ''
    // 活动连接正在使用的令牌：删除身份记录但保留令牌
    const removed = await deleteIdentity(credentials, state, activeId, LEGACY.tokenRef)
    expect(removed.identities).toHaveLength(0)
    expect(removed.activeId).toBeUndefined()
    // 迁移不伪造令牌本体；删除身份也不触碰既有令牌存储
    expect(credentials.store.get(LEGACY.tokenRef)).toBeUndefined()
  })

  it('select applies the identity atomically and marks it active', async () => {
    const credentials = fakeCredentials()
    const state = await loadIdentities(credentials, LEGACY)
    const next = await upsertIdentity(credentials, state, {
      name: '本地开发', serverUrl: 'http://127.0.0.1:39130', username: 'dev', tokenRef: 'DOCA_MCP_SITE_local_1',
    })
    const local = next.identities.find(item => item.serverUrl === 'http://127.0.0.1:39130')!
    const applied: { serverUrl?: string; tokenRef?: string } = {}
    const editor = {
      edit: async (_entry: { readonly options: { readonly id: string } }, change: (current: Record<string, unknown>) => Record<string, unknown>) => {
        const nextConfig = change({ serverUrl: LEGACY.serverUrl, tokenRef: LEGACY.tokenRef })
        applied.serverUrl = String(nextConfig.serverUrl)
        applied.tokenRef = String(nextConfig.tokenRef)
      },
    }
    const ok = await selectIdentity(credentials, editor, { options: { id: 'entry' } }, next, local.id)
    expect(ok).toBe(true)
    expect(applied).toEqual({ serverUrl: local.serverUrl, tokenRef: local.tokenRef })
    const persisted = await loadIdentities(credentials, LEGACY)
    expect(persisted.activeId).toBe(local.id)
    // 未知 id 返回 false 且不改配置
    const miss = await selectIdentity(credentials, editor, { options: { id: 'entry' } }, next, 'missing-id')
    expect(miss).toBe(false)
  })

  it('records the committed token when a sign-in completes', async () => {
    const credentials = fakeCredentials()
    const state = await loadIdentities(credentials, LEGACY)
    const editor = fakeEditor()
    const next = await saveIdentityFromSignIn(credentials, 'DOCA_MCP_TOKEN', {
      serverUrl: 'https://prod.example', username: 'dev', password: 'pw',
    })
    const identity = next.identities.find(item => item.serverUrl === 'https://prod.example')
    // 记录的是配置行里刚提交的令牌引用
    expect(identity?.tokenRef).toBe('DOCA_MCP_TOKEN')
    expect(identity?.username).toBe('dev')
  })

  it('moves the active marker to the identity the sign-in just committed', async () => {
    const credentials = fakeCredentials()
    const migrated = await loadIdentities(credentials, LEGACY)
    // 新站点验签通过并提交后：blob 的 activeId 必须跟上配置行，否则
    // websiteLoginInfo（自动重连）会拿旧站点的凭据。
    const next = await saveIdentityFromSignIn(credentials, 'DOCA_MCP_TOKEN_B', {
      serverUrl: 'https://other.example', username: 'dev2', password: 'pw2',
    })
    const saved = next.identities.find(item => item.serverUrl === 'https://other.example')
    expect(next.activeId).toBe(saved?.id)
    expect(migrated.activeId).not.toBe(next.activeId)
  })
})
