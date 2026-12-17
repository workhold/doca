# Implementation plan

**Spec**: [Shared rich-text heading folds](spec.md)

**Date**: 2026-12-16

Base Slate work on 0.4.37 at `de330ab` in the Slate repository. Move the existing control into the gutter and reserve adjacent hit areas for the chevron and grip. Keep the hover target continuous from the heading to either control. Preserve keyboard and touch interaction with the existing accessible button.

Read an optional string `foldState` from the top-level paragraph model. Explicit editor toggles update the heading through Slate so the normal Yjs adapter emits one `setBlock` update. The host uses its current authorization, durable ACK and reconnect paths. Derive visibility from the current heading hierarchy and shared state. Reader toggles and navigation use temporary view overrides. Let an incoming change to the stored heading value take precedence over a stale local override. Presentation and exports render the full content.

Use the approved schema 3 retention and rollback behavior in the spec. Use a published Slate 0.4.37 artifact to create and read the old checkpoint and replay later changes. Test the local Slate archive with the built host in an isolated database. Record the exact build and checks in [validation](validation.md).

| Acceptance | Source or contract change | Verification |
| --- | --- | --- |
| AC-001 | Slate heading gutter and Doca page insets | Browser pointer, keyboard and touch geometry |
| AC-002 | Slate section projector and existing Yjs node mutation | Two editor tabs, nesting, saved value, reload and remote echo checks |
| AC-003 | Page-local reveals and reader overrides | Outline, find, comments, reader permissions, export and idle write checks |
| AC-004 | Optional string on existing paragraph nodes | Published 0.4.37 checkpoint, rollback projection, ordinary older-runtime edit and re-upgrade |
| AC-005 | Packed Slate build and Doca host contract | Package import verification, type checking and isolated compiled Web QA |
