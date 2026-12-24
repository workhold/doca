# Implementation plan

**Spec**: [Opt-in history sampling](spec.md)

## Acceptance mapping

- AC-001 Archive one snapshot per verified immutable object with bounded durable jobs. Exercise listing, restore and failure paths on isolated documents.
- AC-002 Stamp eligibility in recordVersion. Use a shared policy lock when committing, match the batch and candidate rows twice and requeue interrupted work. Exercise toggle races, retry and concurrent workers.
- AC-003 Add revision-checked admin routes, security audit and a localized switch in storage settings. Exercise authenticated requests and browser interactions.
- AC-004 Use current DDL and schemaEvolution. Queue old excess rows and incomplete groups after disabling. Test preserved values, drift rejection and repeated startup on isolated databases.

## Recovery

Follow the approved deployment and preservation rules in [the specification](spec.md). No schema generation change or editor upgrade.
