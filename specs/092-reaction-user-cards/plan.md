# Reaction participant plan

[Specification](spec.md)

- AC-001 changes the existing localized reaction count message without changing keys or placeholders.
- AC-002 opens one shared UserBadge card at the activated row. Keep card state separate from hover dismissal. Verify against the isolated Chrome fixture.
- AC-003 shares the existing scoped query and cursor between two routes. Project display names for reaction-people and return object rows for reaction-participants. Check duplicate names, anonymous reads, revoked access and paging in the community suite.
- AC-004 validates response entries before appending them. Check a missing route, verify comment visibility, then retry against the current endpoint.
- AC-005 mounts Web sources from 22be3a10 against an isolated server and opens both types of participant lists. Check for workspace recovery and editor unmounts.
