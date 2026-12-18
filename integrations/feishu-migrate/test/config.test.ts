import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("CONFIG.migrationTimeZone", () => {
  it("defaults to Asia/Shanghai", async () => {
    vi.resetModules();
    vi.stubEnv("DOCA_MIGRATION_TIME_ZONE", "");
    const { CONFIG } = await import("../src/config.js");
    expect(CONFIG.migrationTimeZone).toBe("Asia/Shanghai");
  });

  it("reads DOCA_MIGRATION_TIME_ZONE", async () => {
    vi.resetModules();
    vi.stubEnv("DOCA_MIGRATION_TIME_ZONE", "UTC");
    const { CONFIG } = await import("../src/config.js");
    expect(CONFIG.migrationTimeZone).toBe("UTC");
  });

  it("falls back to Asia/Shanghai for an invalid zone", async () => {
    vi.resetModules();
    vi.stubEnv("DOCA_MIGRATION_TIME_ZONE", "Mars/Olympus");
    const { CONFIG } = await import("../src/config.js");
    expect(CONFIG.migrationTimeZone).toBe("Asia/Shanghai");
  });
});

describe("CONFIG import limits", () => {
  it("uses the official Doca import limits", async () => {
    vi.resetModules();
    vi.stubEnv("DOCA_MAX_INITIAL_IMPORT_BYTES", "16777216");
    vi.stubEnv("DOCA_IMPORT_BODY_LIMIT", "33554432");
    const { CONFIG } = await import("../src/config.js");
    expect(CONFIG.maxInitialImportBytes).toBe(768 * 1024);
    expect(CONFIG.maxImportBodyBytes).toBe(4 * 1024 * 1024);
  });
});

describe("CONFIG.videoMode", () => {
  it("defaults to video rendering", async () => {
    vi.resetModules();
    vi.stubEnv("DOCA_FEISHU_VIDEO_MODE", "");
    const { CONFIG } = await import("../src/config.js");
    expect(CONFIG.videoMode).toBe("video");
  });

  it("can degrade videos to attachments", async () => {
    vi.resetModules();
    vi.stubEnv("DOCA_FEISHU_VIDEO_MODE", "attachment");
    const { CONFIG } = await import("../src/config.js");
    expect(CONFIG.videoMode).toBe("attachment");
  });
});
