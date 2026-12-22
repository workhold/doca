# Plan for [site defaults](spec.md)

Base 227dfcf1 (0.3.33). Full scope covers persistent JSON, admin-only writes and authenticated template resolution. Follow [creation resources](../../docs/creation-resources.md) and [database evolution](../../docs/database-schema-evolution.md).

1. Add server routes using account_settings revision checks and transactional security audit. Resolve cards in the current principal's context outside database write transactions. No DDL or provider-specific identifiers.
2. Reuse the template picker under platform settings. The Web create menu offers quick creation alongside the existing picker. Only explicit selections go to the existing resource endpoint. Keep the original destination and document authorization checks.
3. Test access failures, format and revision conflicts, retained data, disabled providers, explicit blank creation and all three formats on isolated data. Record actual checks with their limits.
