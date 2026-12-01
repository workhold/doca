# Validation

**Spec**: [Feature specification](spec.md)
**Result**: passed

- **AC-001**: Android 15 started from 0.1.0 with an actual query file. The 0.3.4 APK removed it and subsequent queries and cold starts left it absent. A local native mock verified the exact file and idempotent deletion.
- **AC-002**: A separate plugin file, two saved backends and their original sessions survived the in-place upgrade. Switching backends loaded the selected backend's fixture documents.
- **AC-003**: Verified `app.doca.mobile` version 0.3.4 code 3 and the same signing certificate as the reconstructed 0.1.0 code 1 APK. Android 15 installed it over 0.1.0 and opened the existing signed-in workspace.

[Release verification](../../docs/verification/release-0.3.4.md)
