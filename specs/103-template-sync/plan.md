# Plan

**Spec**: [Scope](spec.md)

AC-001 and AC-002 use a strict pack parser, native validation, a source-to-local mapping and a content digest independent of publication changes. Keep source edition separate from the optimistic local revision. Explicitly linked rows require confirmation on first replacement. AC-003 checks only the fixed official manifest and verifies bounded downloads by digest. AC-004 adds both tables to the latest DDL and schemaEvolution. Back up before upgrading all instances. Fail atomically. Preserve new data and stop writes for separate recovery review before downgrading. AC-005 reuses host toolbar components and local editor sessions.

Validate isolated HTTP flows, rejected downloads, retained released rows on three database engines, editor create/save/reopen, locale catalogs, type checks and build.
