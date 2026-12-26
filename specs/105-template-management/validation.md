# Local verification

**Spec**: [Template management](spec.md)
**Result**: passed

## AC-001

Chrome with the production Web bundle and isolated SQLite. At 1440 and 760 px the language selector, check and import buttons had identical top coordinates and a height of 36 px. At 520 px the selector moved above the buttons. No live upgrade was available for the unpublished designs.

## AC-002

The template authoring QA script verifies that 13 imports do not hide earlier admin drafts. Approval yields a published site copy and a retained submission. Copying a library entry from page two opens a site draft. All five native editors saved and reopened, with bold text verified in the document and Markdown editors. No API, database, permission or editor model changes.

## AC-003

Rebuilt eight packs, 45 templates each. In isolated SQLite, upgraded all 360 published entries from the separate 2.2.0 packs. Verified stable IDs, published state, identical content to the new pack, no writes to other languages and 45 skips per repeated import. Created and reopened 360 documents. Checked 584 formula values, changed inputs for stock, discounts and grades across eight languages and checked slide bounds. Chrome spot checks cover five formats in Chinese and two in Russian. Generated evidence is in artifacts/verification/template-management. No deployment or full visual review of all translations.
