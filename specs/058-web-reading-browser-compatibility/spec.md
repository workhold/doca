# Browser compatibility for Web reading

**Level**: standard
**Status**: verified
**Created**: 2026-12-15
**Decision**: The user approved the Chrome/Edge 109 Web reading scope, existing PDF legacy build, verification matrix and Web-only rollback in the issue #235 implementation conversation on 2026-12-15.

## Scope

Doca 0.3.22 can show an empty shell when opening a library or document on Chromium 109. Its PDF viewer can choose the modern PDF.js build while a concurrent preview is still loading the legacy build. This change covers Web sign-in, library and document reading, and preview and download of managed PDF files. The change is standard because it alters observable browser behavior within the existing Web shell and file viewer.

## Acceptance

- **AC-001**: In the built Web app on Chromium 109, a user can sign in, open a library and open a document. Leaving a resource aborts its pending request. An active resource detail request can time out after ten seconds and follow the existing retry path.
- **AC-002**: An unexpected workspace exception produces a localized recovery screen with retry and a working route back to Home.
- **AC-003**: Chromium 109 and a browser with the Chromium 119–125 PDF API gap can render the text and scanned PDF fixtures. The viewer keeps the compatible Worker across simultaneous previews and subsequent opens on the same page. A managed PDF that fails to render still offers its original download.
- **AC-004**: A current Chrome control uses the modern PDF.js pair, with previous WebKit selection kept by the installed viewer. The Web production build targets Chrome and Edge 109.

## Compatibility decision

Chrome/Edge 109 is the minimum acceptance version for the Web reading paths above. The host retains the current HTTP, document, PDF, database and local replica formats. Existing content and downloads use the same stored bytes and IDs. For browsers with the required APIs, resource reads compose cancellation with the available native method and the file viewer uses its normal automatic mode. When the required PDF capabilities are missing at startup, the Web host selects the installed legacy PDF.js main thread and Worker as a pair for that page. A failed managed preview continues to offer a download of the original.

Verification uses Chromium 109 on macOS, current Chrome, and the 119–125 PDF API gap simulated in current Chrome. Roll back by restoring the previous Web entry and its matching assets together, with the existing stored data in place.

## Design

Preserve the resource effect's abort reasons, per-request ten-second deadline and current retry handling. The Web abort helper composes a local signal where `AbortSignal.any` is unavailable and recovers the signal's reason when fetch reports a generic `AbortError`. The shell catches React errors with localized recovery actions. Record the PDF mode before any lazy PDF module can install its platform methods, and use the installed file viewer's `compatibilityMode` option with its existing Worker URLs. See the [Web reading contract](../../docs/document-experience.md#web-reading).

## Tasks

- [x] T001 Restore cancellable and bounded library and document detail requests. AC-001.
- [x] T002 Provide a shell recovery screen with retry and Home. AC-002.
- [x] T003 Stabilize the PDF.js pair and set the Web build target. AC-003, AC-004.
- [x] T004 Verify browser and fallback behavior and record the Web reading contract. AC-001, AC-002, AC-003, AC-004.

## Validation

**Result**: passed

The macOS browser checks used a production Web build based on Doca 0.3.22 (`7ce40b79`), an isolated in-memory SQLite host, synthetic documents and repository PDF fixtures. Win7 and Microsoft Edge device checks remain pending.

- AC-001 passed in Chromium 109.0.5414.46. The Web form signed in, and a library plus rich text, Markdown, spreadsheet, canvas and presentation documents opened. Navigating away cancelled a pending detail request. The ten-second deadline produced `TimeoutError` on the signal and the workspace retried successfully even though fetch rejected with `AbortError`. [Abort regression](../../tests/abort-signal.test.ts)
- AC-002 passed in Chromium 109. The localized recovery screen appeared after an injected workspace exception, supplied a retry action and returned to the signed-in Home when selected.
- AC-003 passed in Chromium 109 and in Chrome 158.0.8127.108 with `URL.parse` removed before startup to simulate the Chromium 119–125 feature gap. Sidebar and dialog previews rendered text and scanned PDFs in the same page. Both kept the legacy Worker on the next open. In Chromium 109 the invalid PDF fallback downloaded bytes matching the upload. [PDF browser regression](../../scripts/qa-file-pdf-preview.mts)
- AC-004 passed with the Web production build and current Chrome. Chrome 158 opened the same library and five document formats and retained the modern Worker through simultaneous and consecutive previews. The existing viewer still handles platform-specific selection when the host passes `auto`.

Type checking, the 50 targeted Vitest cases, the documentation and SDD checks, and the 13 SDD checker tests passed. Browser results and run logs are under `artifacts/verification/web-reading-browser-compatibility/`.

## References

[Issue #235](https://github.com/workhold/doca/issues/235) · [Doca workflow](../../docs/sdd.md) · [Module index](../../docs/sdd-module-index.md) · [Repository rules](../../AGENTS.md)
