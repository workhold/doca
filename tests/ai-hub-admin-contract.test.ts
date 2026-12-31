import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { catalogs, locales } from "@doca/i18n";

const source = [
  "ai-hub-unified.tsx",
  "hub-model-dialogs.tsx",
  "hub-slot.tsx",
  "hub-skills.tsx",
  "hub-migration.tsx",
  "hub-view.ts",
]
  .map((name) =>
    readFileSync(
      resolve(process.cwd(), "apps/web/src/features/ai", name),
      "utf8",
    ),
  )
  .join("\n");
const css = readFileSync(
  resolve(process.cwd(), "apps/web/src/features/ai/ai-hub-unified.css"),
  "utf8",
);

const requiredKeys = [
  "aiHub.title",
  "aiHub.migrationNotice",
  "aiHub.pageTitle",
  "aiHub.addCapability",
  "aiHub.rollbackConsent",
  "aiHub.inheritChat",
  "aiHub.imageOptions",
  "aiHub.memoryHelp",
  "aiHub.skillsTab",
  "aiHub.slot.chat",
  "aiHub.slot.search_summary",
  "aiHub.slot.vision",
  "aiHub.slot.image_generation",
  "aiHub.slot.embedding",
  "aiHub.slot.rerank",
  "aiHub.fallback.image_generation",
  "aiHub.slotNotice.chat",
  "aiHub.slotNotice.search_summary",
  "aiHub.slotNotice.vision",
  "aiHub.slotNotice.image_generation",
  "aiHub.slotNotice.embedding",
  "aiHub.slotNotice.rerank",
  "aiHub.imageOverride.generate",
  "aiHub.imageOverride.reference",
  "aiHub.imageOverride.edit",
  "aiHub.legacyRollback",
  "aiHub.legacyActiveHint",
  "aiHub.legacyEncryptedHint",
  "aiHub.legacyProbeHint",
  "aiHub.legacyUnknownHint",
  "aiHub.legacySkippedHint",
  "aiHub.legacyManualOnly",
  "aiHub.legacyPartial",
  "aiHub.notConfigured",
  "aiHub.usesChat",
  "aiHub.setupModelHint",
  "aiHub.testModelHint",
];

it("keeps the administrator IA at two tabs with all six Hub slots", () => {
  expect(source).toMatch(/items=\{\[\s*\["hub", t\("aiHub.title"\)\]/);
  expect(source).toContain('["skills", t("aiHub.skillsTab")]');
  for (const slot of [
    "chat",
    "search_summary",
    "vision",
    "image_generation",
    "embedding",
    "rerank",
  ]) {
    expect(source).toContain(`"${slot}"`);
  }
  expect(source).not.toContain('t("aiAdmin.tab.models")');
  expect(source).not.toContain('t("aiAdmin.tab.tools")');
});

it.each(locales)("localizes Hub controls in %s", (locale) => {
  for (const key of requiredKeys) {
    expect(
      catalogs[locale][key as keyof (typeof catalogs)[typeof locale]],
      key,
    ).toBeTruthy();
  }
});

it("keeps the Hub API path and sensitive-data redaction contract visible", () => {
  expect(source).toContain("/admin/ai/hub/unified");
  expect(source).toContain("safeError");
  expect(source).not.toContain("credentialRef");
  expect(source).not.toContain("apiKey}");
  expect(source).not.toContain("hasCredential && connection.credential");
  expect(source).not.toContain("error.message");
});

it("keeps revision CAS on mutable Hub resources", () => {
  expect(source).toContain("path(`/slots/${slot}`)");
  expect(source).toContain("revision: binding.revision");
  expect(source).toContain('api(path("/policy"), "PUT", value)');
  expect(source).toContain("revision: policy?.revision ?? 0");
  expect(source).toContain('path(`/services/${service.id}`), "PATCH"');
  expect(source).toContain("revision: service.revision");
  expect(source).toContain('path(`/models/${model.id}`), "PATCH"');
  expect(source).toContain("revision: model.revision");
});

it("keeps the Hub interaction polish contract", () => {
  expect(source).toContain("probeModel");
  expect(source).toContain("path(`/models/${model.id}/probe`)");
  expect(source).toContain("legacyPreviewOpen");
  expect(source).toContain('t("aiHub.legacyImport")');
  expect(source).toContain('t("aiHub.saveStrategy")');
  expect(source).not.toContain(
    'setDialog({ kind: "connection", value: connection })',
  );
  expect(css).toContain(".ai-hub-unified button");
  expect(css).toContain("height: 32px");
  expect(css).toContain("border-radius: 8px");
  expect(css).toContain(".ai-hub-card-footer");
  expect(css).toContain("light-dark(#166534");
  expect(css).toContain("light-dark(#b42318");
});

it("has dark-mode and narrow-layout rules for the Hub surface", () => {
  expect(css).toMatch(/@media[^{]*max-width/i);
  expect(css).toMatch(/light-dark|prefers-color-scheme|dark/i);
  expect(css).toContain("min-width: 0");
  expect(css).toContain("text-overflow: ellipsis");
});
