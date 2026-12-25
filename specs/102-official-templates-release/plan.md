# Delivery plan

**Spec**: [Scope](spec.md)

## Summary

AC-001 uses source PRs and npm tarballs compared with the isolated builds from 099. AC-002 assembles version 1 JSON from single-template exports and exercises the existing authenticated HTTP handlers. AC-003 updates documentation, checks isolated databases and host builds, then uses a matching tag for the release workflows. No user documents or production databases are used.

AC-001 adds a release check rejecting editor overrides introduced by the local archive packer. AC-003 includes the template suite in the PostgreSQL 17/18 workflow.
