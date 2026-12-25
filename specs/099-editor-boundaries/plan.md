# Editor package integration plan

**Spec**: [Scope](spec.md)

## Decisions and boundaries

Use each package's own TypeScript entry points. Build hash-qualified local tarballs and install with pnpm. Replace direct host calls with public commands. Run without user documents, keep transaction and outbox ownership, authorization and host-specific resource checks unchanged. Restore previous code and package pins together on rollback, retaining all later writes. No database or editor schema upgrade.

## Acceptance mapping

| ID | Surface | Check |
| --- | --- | --- |
| AC-001 | Slate editor and Yjs | Inline and comment round trips, history and undo |
| AC-002 | Workbook | Insert, resolve, touch, clipboard, image and find |
| AC-003 | Canvas model | Headless commands, undo and projection |
| AC-004 | Slides and Markdown | Package and codec tests |
| AC-005 | File and view adapters | PDF, media, comparison and layout |
| AC-006 | Host | Package checks, isolated integration, typecheck, build, SDD and docs |

## Local installation

Build Slate with `yarn typecheck && yarn build:lib`, Sheet and Slides with `yarn build`, and Markdown and Canvas with `yarn build:lib`. From the Doca root run the following commands with the five source directories in place of the variables.

```sh
node scripts/pack-local-editors.mjs "$SLATE" "$SHEET" "$MARKDOWN" "$SLIDES" "$CANVAS"
pnpm install --no-frozen-lockfile
pnpm install --frozen-lockfile
```

The packer checks the package names, verifies that each archive contains build output, and updates the exact dependency versions and local pnpm overrides. Local archives live under the ignored verification directory. A separate checkout needs the edited package sources or the five matching archives. Do not release with these local overrides. Registry publication, registry pinning and deployment are separate work.

For AC-007, extract the baseline from Git into isolated verification storage, install its frozen registry lockfile and build it separately. Exercise each build against its own in-memory data. Check visible controls, geometry, screenshots, interaction outcomes and persistence. Use the current package checks for the two intentional positioning corrections.

AC-008 uses identical profile and interaction inputs for each pair. Treat a control or box difference as a mismatch even if the overall pixel count is small. Inspect any screenshot differences and keep raw output under the verification directory.

AC-009 places the pre-edit rule in the host and five package contributor instructions. The integration skill, project spec override and PR template carry the decision through review. Apply this to editor work at all SDD levels without a new approval gate.

A rapid selection collapse exposed a shared focus race. Slate already exports blur. Doca owns the link form and must hand off focus through that command after retaining the selection. Compare settled states on both hosts and verify immediate input on the candidate. Sheet owns native popup anchoring, including the overflow layout. The mobile host owns the timing of its WebView injection.
