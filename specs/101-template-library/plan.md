# Plan

**Spec**: [Library](spec.md)

## Summary

AC-001 and AC-002 use the existing App destination, resource picker, typed filters, native preview and host dialogs. AC-003 adds two host-owned providers through templates.v1, authenticated CRUD and revision-checked review. Import a manually supplied package, never fetch a remote release on startup. Enforce native content validation and reject unsupported assets. AC-004 adds only the approved tables in the latest DDL and schemaEvolution.

## Validation and recovery

Exercise isolated authenticated HTTP and database tests, desktop and narrow browser checks, typecheck and SDD checks. Keep output in artifacts/verification/template-library. Do not open the user's database. Preserve all post-upgrade writes and seek separate approval before downgrade.
