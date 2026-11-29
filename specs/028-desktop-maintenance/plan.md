# Desktop maintenance plan

[Specification](spec.md)

## Design

- Extend the tab shell’s menu and tooltip. Keep backend switching on the original loopback manager endpoint. Route the two maintenance choices through a fixed enum on the same authenticated loopback channel.
- Open maintenance screens from the bundled Tauri frontend. Use the workspace locale. Keep native commands guarded by the expected window label. The workspace WebView receives no IPC permissions.
- Enumerate the app’s default and identified WebKit data stores on macOS. On Windows enumerate the default browser profile and the app’s workspace WebView directories and use WebView2’s profile API. Clear only resource and Cache Storage data using the browser engine. The resource cache is the WebKit memory and disk cache on macOS and the WebView2 disk cache on Windows. The app’s download staging files support active downloads and have an existing startup cleanup. Offline replicas and pending writes are document storage.
- Measure the two cache categories from their app-scoped disk directories off the UI thread. Display category sizes and their sum after reading and after clearing. Memory is managed by the engine. An unreadable measurement is unavailable. Size discovery is read-only and the browser engine stays responsible for clearing.
- Read stable desktop versions from the project’s public GitHub Releases API with a short timeout and use the bundled app version for comparison. Use the fixed project release origin for external links.
- Build and verify both platform installers with the existing desktop release workflow. Verify the public Release and download checksums.
