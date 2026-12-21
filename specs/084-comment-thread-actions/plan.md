# Thread actions and participant lookup plan

[Specification](spec.md) · Web and server based on 0.3.32 and the local comment presentation change.

- AC-001 uses a shared heading in the rich-text and region comment views. Reuse the existing ordered roots, source reveal operations and version-checked resolution endpoint.
- AC-002 and AC-003 keep the summary bounded and render a separate scrollable popover on demand. Cancel pending reads on close. Preserve interactive and read-only states.
- AC-004 queries 20 names per page in reaction order within the existing resource transaction. Validate authorization, message scope and cursor on all requests. No editor package changes.
