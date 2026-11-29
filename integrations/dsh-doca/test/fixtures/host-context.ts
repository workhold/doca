import { Context, type Fiber, type Plugin } from '@deepseek-ai/cordis'

/**
 * A real Cordis root context with the host services the plugin's `inject`
 * names, each provided the way DSH mounts it: by a sibling plugin entry
 * (`ctx.provide` inside its own fiber), never by an ancestor of the plugin.
 *
 * Loading the plugin through `root.plugin(...)` makes Cordis's inject rule
 * part of the test, which a plain fake context cannot show: a service the
 * plugin neither injects nor reads through `ctx.get` throws here exactly as
 * it does in the host (`ReflectService.handler.get`).
 */
export async function hostContext(services: Readonly<Record<string, unknown>>): Promise<{ root: Context; dispose(): Promise<void> }> {
  const root = new Context()
  const siblings: Fiber[] = []
  for (const [name, value] of Object.entries(services)) {
    siblings.push(await root.plugin({
      name: `test-host:${name}`,
      apply(ctx: Context) {
        ctx.provide(name, value)
      },
    }))
  }
  return {
    root,
    async dispose(): Promise<void> {
      for (const fiber of siblings) await fiber.dispose()
    },
  }
}

/**
 * The plugin as DSH's loader hands it to `registry.plugin`: the module
 * namespace carries `name`, `inject`, `Config` and `apply`, and the loader
 * validates the config row through `Config` before `apply` runs.
 */
export function pluginEntry(module: {
  name: string
  inject: readonly string[]
  Config: unknown
  /** The entry's `apply`; its own parameter types are the plugin's business, not Cordis's. */
  apply: (...args: never[]) => unknown
}): Plugin {
  return module as unknown as Plugin
}
