# Validation: Assistant Runtime Contract and Mastra Adapter

**Spec**: [Assistant Runtime Contract and Mastra Adapter](spec.md)
**Result**: passed

## Scope

2026-12-27, source revision `0d8f128a3dff4ab4791a8b7773ee60413323b6cd` plus this change, Node `v26.13.0`, pnpm `11.25.0`, Doca `0.3.39`, and Mastra core `1.66.0`, memory `1.29.0`, libsql `1.22.5`, pg `1.24.0`. Existing unrelated working changes are preserved. No user documents, production database, hosted model, deployment or package publication are used.

The follow-up rechecked the working tree on `43c6af7935239f3b79ca80edad3582ba557d64c3` with Node `v26.13.0`, pnpm `11.25.0`, Vitest `4.1.11`, Python `3.12.16` and WeasyPrint `70.0`. Counts in the first table are historical results for the two implementation phases. The final audit below covers the subsequent fixes.

## Acceptance results

| Acceptance ID | Command or observation | Result and limits |
| --- | --- | --- |
| AC-001 | `pnpm typecheck`; `tests/ai-runtime-contract.test.ts` | Passed. Contract exports are Mastra-free and the descriptor is stable. |
| AC-002 | Source audit with `rg 'from "@mastra/' apps/server/src/services/ai`; focused AI tests | Passed. Production Mastra imports are limited to `runtime/mastra-adapter.ts`; 5 focused files and 34 tests passed. |
| AC-003 | `tests/ai-runtime-contract.test.ts`; runner and route source inspection | Passed. `default.doca-assistant` uses the Mastra descriptor and the existing pump, cancel and close lifecycle. |
| AC-004 | `tests/ai-history.test.ts`, `tests/ai-attachments.test.ts`, `tests/ai-model-stream-boundary.test.ts`, source audit | Passed. Existing history, attachment, stream boundary and checkpoint paths remain unchanged. |
| AC-005 | `pnpm typecheck`; focused tests; extended AI tests; `pnpm sdd:check`; `pnpm test:sdd` | Passed for the changed scope. Contract test 4/4, focused AI/plugin suite 34/34, extended non-canvas suite 102/102, SDD check passed, SDD tests 13/13. |
| AC-006 | `pnpm docs:check`; module-index and runtime-contract review | Passed. Documentation check reported 1,393 documents and 8,497 links. |
| AC-007 | Production source audit with `rg 'from "@mastra/' apps/server/src/services/ai --glob '!**/runtime/mastra-adapter.ts'`; runner, memory, history and delivery inspection | Passed. No direct Mastra imports or Mastra-shaped types remain in those host modules. They consume `runtime/facade.ts` functions and Doca-owned types. |
| AC-008 | `tests/ai-runtime-facade.test.ts`; focused AI suite; `pnpm typecheck` | Passed. The facade delegates agent, tool, skill, memory, observational-memory and workflow operations, uses method wrappers for framework memory objects, normalizes stream payloads and retains current model output, owner scope and workflow semantics. |
| AC-009 | `pnpm exec vitest run tests/ai-runtime-contract.test.ts tests/ai-runtime-facade.test.ts tests/ai-history.test.ts tests/ai-attachments.test.ts tests/ai-model-stream-boundary.test.ts tests/plugin-ai-capability.test.ts` | Passed. Six files and 39 tests passed, including facade agent, tool, skill, memory, workflow and runtime lifecycle coverage. |
| Regression | `pnpm exec vitest run tests/ai-runtime-contract.test.ts tests/ai-runtime-facade.test.ts tests/ai-history.test.ts tests/ai-attachments.test.ts tests/ai-model-stream-boundary.test.ts tests/plugin-ai-capability.test.ts tests/ai.test.ts tests/ai-delivery.test.ts tests/ai-agent-skills.test.ts tests/ai-creation-resource-schema.test.ts tests/ai-canvas-view.test.ts tests/creation-resource-retrieval.test.ts tests/material-collections.test.ts`; `pnpm test:sdd` | Passed. Thirteen default-assistant/runtime files and 153 tests passed in the expanded rerun. SDD tests passed 13/13. |

## Audit and reproduction

Logs below are relative to `artifacts/verification/assistant-runtime-contract/`.

### Default assistant

- AC-001, AC-003, AC-008 and AC-009. Before the audit fixes, `runtime-red.log` recorded seven failing assertions across three files. The tests reproduced invalid manifest array entries, bypassed direct tool validation, undeclared stream events, leaked workflow state and three checkpoint scenarios bypassing runtime dispatch. `browser-red.log` separately reproduced a failing browser job. The browser code attempted to reassign a frozen facade method.
- Direct calls now use the same validated execution path as agent calls. The browser guard runs there before invoking the tool. Fresh jobs enter `execute`, jobs with saved results enter `resume`, and the original job code still validates the checkpoint. Both MCP paths use `externalTools`. Other implementation stream events produce one `progress` tick each, preserving cancellation and publication opportunities. Both workflow entry points return only status, error and tripwire reason where present.
- AC-002 and AC-007. `runtime-imports.log` records the production import audit. Only the adapter imports Mastra. Only the facade imports that adapter in production. The adapter owns the actual storage instance as well as the memory and observation method wrappers.
- AC-004. The persisted message, checkpoint and provider metadata paths remain in place, including `providerOptions.mastra.modelOutput` and the installed Mastra memory patch. No database, persisted JSON, public plugin SDK, compatibility or editor package change was made.
- Intermediate parallel regression with the configured PDF interpreter passed 140 tests across ten files, including browser assistant, MCP, checkpoint recovery and both renderer suites. See `runtime-targeted.log`. Additional guard and runtime delegation assertions were added before the final run.

### Local test environment

AC-010 began with 18 failures across three files, 3,944 passing tests and 11 conditional skips in `full-tests.log`. The separate `extended-tests.log` includes the missing Canvas font error.

- Both Canvas suites ran Vite with `emptyOutDir` on the same directory while native workers were opening the SDK and font. Each test build now uses its own staging directory and renames complete files into place. There is no persistent lock or signature cache. A killed build cannot block the next build. The production build and renderer are unchanged.
- The 10.8 MB PNG equality assertion had a separate cost. In `profile-buffer.log`, an equal-buffer comparison took about 16.8 s with Vitest deep equality and 1.3 ms with native `Buffer.equals`. Both detected a changed final byte. The Canvas source check and Qwen decoded RGBA comparison both compare every byte. Size, render, document, request count, retry and usage assertions remain in force.
- The default Python 3.9.6 lacked WeasyPrint. The lockfile requires Python 3.11 or newer through Pillow and FontTools. With the existing isolated renderer, all ten real PDF tests passed in `pdf-configured.log`. A separate environment installed the pinned packages again. On this Mac, Pango and its missing native dependencies were extracted from cached Homebrew bottles into the isolated environment. No system package or product error handling changed. See `pdf-versions.log`, `pdf-install.log` and the [source setup](../../docs/development.md#pdf-rendering-for-source-development).
- Node 26 can expose an undefined `localStorage` global when no storage file is configured. The phone suite binds the Vitest jsdom window's real storage and prototype per test and restores globals afterward. The denied-storage test still mocks the real prototype. The phone, file explorer and PDF files passed 24 tests together with `--maxWorkers=1` in `phone-pdf.log`. The Node experimental warning may still appear in workers.
- A clean source copy was created from tracked files plus this change's new sources, excluding existing dependencies, local configuration and generated builds. `pnpm install --offline --frozen-lockfile` installed the workspace using the local package store. Python 3.12 created a fresh virtual environment and pip installed all 13 pinned packages from `docker/pdf-requirements.txt`. Module resolution, WeasyPrint version and `pip check` were verified independently in this copy. See `clean-install.log`, `clean-pdf-install.log` and `clean-dependencies.log`.

## Final verification

The first full rerun with the configured renderer passed all three original failing suites. Two other tests exceeded 15 seconds while multiple worktrees were running under load. The Qwen download test still used generic equality for a 4 MiB RGBA buffer. The native installer test starts three subprocesses and exceeded the limit by about 2.1 seconds. No native installer code or timeouts changed. See `full-audit.log` for the 3,967 passes, two timeouts and 11 existing conditional skips before the pixel comparison fix.

The clean copy ran the following command after installing the pinned renderer and exporting `DOCA_PDF_PYTHON`. It began without a compiled Canvas renderer. All 189 tests in ten files passed. Qwen retries took 1.16 s, the large Canvas PNG check took 2.24 s and native setup took 5.20 s. The generated SDK and font matched the original tree's build byte for byte. See `clean-targeted.log` and `canvas-build-hashes.log`.

```sh
pnpm exec vitest run --maxWorkers=2 --reporter=verbose \
  tests/ai-canvas-view.test.ts tests/ai.test.ts tests/document-pdf.test.ts \
  tests/phone-betas.test.ts tests/file-explorer-loading.test.ts \
  tests/native-install.test.ts tests/ai-images.test.ts tests/ai-runtime-contract.test.ts \
  tests/ai-runtime-facade.test.ts tests/ai-checkpoint.test.ts
```

| Acceptance | Final local check | Evidence |
| --- | --- | --- |
| AC-001, AC-002, AC-007 | `pnpm typecheck` passed after the final TypeScript edits. The scan found no Mastra package imports outside the adapter in production. | `typecheck-verified.log`, `runtime-imports.log` |
| AC-003, AC-004, AC-005, AC-008, AC-009, AC-010 | With `DOCA_PDF_PYTHON` set, `pnpm test --maxWorkers=3` passed in 476.65 s. 392 files passed, 3 skipped. 3,969 tests passed, 0 failed, 11 skipped. No files or tests were filtered. The capped worker count was a local invocation option. The repository defaults, timeout limits and skip conditions are unchanged. | `full-final.log` |
| AC-010 | The Canvas SDK and font had the expected sizes in all 8,538 samples across both observed file replacements. Both renderer suites and all eight phone preference and ten PDF tests passed. | `canvas-publish.log`, `clean-targeted.log` |
| AC-005, AC-006 | `pnpm sdd:check`, `pnpm test:sdd` (13 passed), `pnpm docs:check` and `git diff --check` passed. | `sdd-verified.log`, `test-sdd-verified.log`, `docs-verified.log`, `diff-verified.log` |

The default-concurrency run above remains recorded separately. The successful complete rerun used three workers. The eight PostgreSQL and three Redis checks require configured isolated services. No new skip was introduced.

## PR review follow-up

On the PR branch at `266ea1b5`, three regression checks first reproduced acceptance of blank manifest fields, a null input reaching a scoped guard, and a runner bypassing the current runtime method. In an isolated source copy with the host version set to `0.3.40`, the original descriptor assertion also failed. These checks used no published release, user data or live provider.

- AC-001 and AC-003. All four contract tests passed in the simulated next-version copy after switching the assertion to `HOST_VERSION` and checking each required scalar for blank values. The real host version remains `0.3.39`.
- AC-003, AC-008 and AC-009. The guarded tool returns a validation error for null, undefined, numbers, booleans, strings and arrays without writing. The resume case also rejects an array. The lifecycle test observes the current runtime's pump, cancellation arguments and shutdown.
- `pnpm exec vitest run --maxWorkers=2` passed 59 tests across the runtime contract, facade, checkpoint, AI source lifecycle, browser assistant, MCP, AI history and plugin AI capability suites. See `pr315/red.log`, `pr315/green.log` and `pr315/next-version-{red,green}.log` under the local verification directory.

## Exclusions

No second runtime, store installation, sandbox, deployed service, public package or live model provider was tested. All model responses used local fixtures. The existing conditional PostgreSQL and Redis tests require separately configured services.
