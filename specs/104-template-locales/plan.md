# Plan

**Spec**: [Language-specific libraries](spec.md)

AC-001 validates the entire directory and emits each language separately. AC-002 publishes versioned GitHub assets and a small per-language release index after byte verification. Use a fixed source, constrained redirects and SHA-256, independent cache keys, in-flight requests and check intervals. AC-003 passes language separately from v2 native data. AC-004 uses the current DDL and schemaEvolution. Back up database and files, upgrade host and Web together. Failed reconciliation rolls back, preserve subsequent writes and review recovery before any downgrade. Never rewrite existing rows during startup.

AC-005 uses the repository release branch and pull request, a tag on the reviewed main commit and the image workflow on that tag. Verify downloads and image platforms after publication.
