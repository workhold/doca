# Comment interaction plan

[Specification](spec.md) · Doca v0.3.31 (79f70204)

- AC-001 uses the existing textarea form submission path with mention and composition priority. Update the host catalogs and check real browser input.
- AC-002 uses a shared picker and reaction buttons in the comment renderer. Fetch summaries for the visible page in one grouped query for resource detail, cursor and targeted reads. Return the caller’s updated summary after a write.
- AC-003 uses the authenticated content route and resource transaction with comment permission and message ownership scoped to the resource. A finite emoji set and composite primary key bound the stored choices. The server supplies the user identity. Exercise access, retries and independent messages in isolated tests.
- AC-004 adds one table to the current Kysely schema, target DDL and reviewed additions. Follow the approved recovery boundary in the specification. Test startup on isolated old structures, including a conflicting object, and document the upgrade and release impact.

Keep raw evidence under artifacts/verification/comment-reactions. No editor SDK or Yjs transaction is required.
