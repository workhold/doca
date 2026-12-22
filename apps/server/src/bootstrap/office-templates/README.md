# Publish Office templates to the system library

Run from the root of a Doca checkout or image containing this command, with its locked runtime dependencies and the fonts used by your organization. Target Doca 0.3.33 with the official `doca.resources.manage` 0.1.6 plugin already installed and enabled. The command uses that plugin's existing system library, separate from any default selection. It does not change browser upload or regular document import.

## Review locally

Stage only files approved for **every site member**, including any hidden slides, spreadsheet tabs, speaker notes and embedded images. Review and remove confidential or active content before staging. Each base filename becomes the template title. A dedicated, read-only directory must contain 1–20 regular files, up to 30 MiB each and 96 MiB total. No subdirectories, links, temporary files or legacy binary formats. Use a separate private output volume.

```sh
node --import tsx apps/server/src/bootstrap/office-templates/index.ts \
  --input /incoming --review /reports/review-01
```

This step is offline. Inspect `report.json`, its warnings and numbered WebP covers in order. Covers approximate the first slide, first sheet or first text blocks, including only a subset of styling. They do not verify all pages. Test complex templates in an isolated site. Only proceed if the loss of fidelity and the internal-use license are acceptable.

## Publish once

Use a short-lived administrator session from the target site. Mount only its raw `doca_session` cookie value in a protected file outside the input and output trees. Keep it out of arguments, logs, manifests and source control. Use the exact HTTPS site origin with no trailing slash. Plain HTTP is limited to loopback testing. Redirects are rejected.

```sh
node --import tsx apps/server/src/bootstrap/office-templates/index.ts \
  --input /incoming --publish "$REVIEWED_DIGEST" \
  --origin https://docs.example.org --session-file /run/secrets/session \
  --receipt /reports/publish-01.jsonl
```

Set `REVIEWED_DIGEST` to the approval SHA-256 from the inspected review. Both runs need identical sources, image, fonts and conversion environment. The digest covers names, file hashes, image hashes, layout counts, covers and warnings. It guards against input drift, and does not confer permissions. Revoke the session after publication.

For Kubernetes use two one-shot Jobs with the same built image, one for review and one for publication. Set `workingDir: /app`, `restartPolicy: Never`, `backoffLimit: 0`, `parallelism: 1`, a time limit and memory/CPU limits. Mount approved files read-only and retain reports on a protected volume. Mount a Secret only on the publish Job. Do not schedule parallel imports or edit library titles during the run. The provider does not offer atomic title reservation.

## Verify and recover

The system library is the enterprise library. Administrators manage its templates and materials in the resource plugin. Verify a new document of each type as a member. No site default changes automatically. Templates and materials are newly created with an internal-use license. Existing titles are checked across pages before uploads.

The API has no atomic batch transaction. A receipt records each intent and each confirmed reference. A missing `complete` means stop, inspect the receipt and verify the library before retrying. An intent without a result may already have committed. Do not automatically rerun. Withdraw confirmed templates in the administration UI after checking default references. Check material dependencies before retiring any assets. Retain originals, receipts and existing documents. Stopping the job disables this import path.

## Limits

- DOCX uses the Slate converter, XLSX the sheet converter with its default import quotas, and PPTX the slides converter. Encrypted packages, macros, external relationships (including external hyperlinks), unsupported media and spreadsheets with embedded images are rejected. Use sanitized OOXML from trusted sources. This is not a malware scanner.
- The presentation pass resolves explicit layout coordinates and selected static labels, solid backgrounds and direct inherited pictures. Solid RGB rectangular text borders become separate shapes. Dynamic fields, complex effects, nested groups, theme styles and animation may be lost. Embedded chart workbooks are omitted. Chart data depends on available caches.
- Only supported PNG, JPEG and GIF resources are published, at most 100 per template and 12 MiB per image. The native template payload must fit 768 KiB, including references and contract metadata. Unused layout images are not uploaded. The tool never fetches external resources.
- Conversions can lose content without warnings. Keep the Office originals. Ordinary browser import and existing collaborative documents continue to use their own paths.
