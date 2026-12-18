import { describe, expect, it } from "vitest";

describe("admin panel stability", () => {
  it("returns the same component type on every render", async () => {
    const host = {
      React: {
        createElement: (type: unknown) => ({ type }),
      },
    } as never;
    // @ts-expect-error the plugin web bundle is plain JavaScript
    const { default: createBundle } = await import("../web/index.js");
    const bundle = (await createBundle(host)) as {
      adminPanels: { render: () => { type: unknown } }[];
    };
    const first = bundle.adminPanels[0]!.render();
    const second = bundle.adminPanels[0]!.render();
    expect(first.type).toBe(second.type);
    expect(typeof first.type).toBe("function");
  });
});

describe("plugin page routes", () => {
  it("registers pages under the host plugin namespace", async () => {
    const host = { React: { createElement: () => null } } as never;
    // @ts-expect-error the plugin web bundle is plain JavaScript
    const { default: createBundle } = await import("../web/index.js");
    const bundle = (await createBundle(host)) as {
      manifest: { pluginId: string };
      routes: { path: string }[];
    };
    expect(bundle.routes.length).toBeGreaterThan(0);
    for (const route of bundle.routes)
      expect(route.path.startsWith(`/plugins/${bundle.manifest.pluginId}/`)).toBe(true);
  });
});
