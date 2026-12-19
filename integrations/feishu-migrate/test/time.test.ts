import { describe, expect, it } from "vitest";
import {
  formatLocalTime,
  formatMigrationTime,
} from "../src/convert/time.js";

describe("formatMigrationTime", () => {
  it("formats UTC instants in Asia/Shanghai by default", () => {
    expect(formatMigrationTime("2026-12-11T01:13:16.938Z")).toBe(
      "2026-12-11 09:13",
    );
    expect(formatMigrationTime("2026-12-11T01:13:16.938Z")).not.toContain("Z");
  });

  it("accepts an explicit IANA time zone", () => {
    expect(
      formatMigrationTime("2026-12-11T01:13:16.938Z", "UTC"),
    ).toBe("2026-12-11 01:13");
    expect(
      formatMigrationTime("2026-12-11T01:13:16.938Z", "America/New_York"),
    ).toBe("2026-12-10 20:13");
  });

  it("keeps a wall-clock time without an offset as-is", () => {
    expect(formatLocalTime("2026-12-01T10:00:00")).toBe("2026-12-01 10:00");
  });

  it("accepts Date instances and keeps midnight as 00", () => {
    expect(
      formatMigrationTime(new Date("2026-12-10T16:00:00.000Z")),
    ).toBe("2026-12-11 00:00");
  });

  it("returns the input when the value cannot be parsed", () => {
    expect(formatMigrationTime("not-a-date")).toBe("not-a-date");
  });
});
