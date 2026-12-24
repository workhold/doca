# History plan

[Specification](spec.md)

- AC-001 Use the installed Slate Yjs runtime on the temporary restore candidate. Reconcile changed structural containers as whole top-level blocks with their original IDs, then submit the combined delta to the existing transaction. Verify the candidate before recording history. Keep HTTP write invalidation and replica sync.
- AC-002 Use a Web Popconfirm on the preview footer and one feedback source. Keep expectedSeq and server-side role checks.
- AC-003 and AC-004 Add GET /resources/:id/versions/current with read_history authorization and a consistent read of current state plus increments. Return a read-only comparison projection. Reuse the existing cancellable pair loader, text and structured previews. Current means committed when requested, excluding pending edits.
- Verify through isolated core tests and Web browser exercises. Roll back by reverting the code and rebuilding Web and server, preserving later edits.
- AC-005 Submit the patch through a PR. Tag the checked merge commit and run the container workflow on that tag. Check the Release, Linux archives, desktop assets and both image architectures.
