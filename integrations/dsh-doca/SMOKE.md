[简体中文](./SMOKE.zh-CN.md) · English

# Smoke checklist on a real DSH desktop

Use the exact DSH version declared in the tarball’s `engines.dsh` (`0.3.0-rc.4` for plugin `0.2.0`). Confirm that an earlier release is rejected without an exemption. On the target desktop, install with `dsh plugin --profile <name> add <tarball>`. Record pass, fail or skipped for each check and where the evidence is.

Use an isolated DSH home and a local Doca development instance. Never run this against a real account or real documents.

## Start-up and connection

1. DSH starts with the plugin enabled and no `did not activate` in the host log. The Plugin Manager shows the title **Doca** and the plugin's description, in the interface language — not the bare package name `@smartdoca/dsh-doca` with an empty description, which is what the host falls back to when the installed package does not export its locale files.
2. A new profile shows the connection form without an empty list. At panel widths of 714, 744 and 920 pixels the decoration never overlaps the address field.
3. Cancel returns to the empty list. Press ＋ to reopen the form. The submit button stays reachable in the narrow sidebar.
4. Signing in to the local site with its address, username and password connects the plugin, saves the identity, and shows the site in the narrow layout without a login page. A wrong password is reported in the form.
5. A site that is slow to answer (put a proxy in front of it that delays the HTML by a few seconds): a cover with a spinner hides the page until the site is signed in. The site's own login page is never visible, however long the load takes. When the site has loaded but its API does not answer, the cover lifts after a few seconds onto the site's own page, not its login form.

## The site in DSH

6. The left entry shows the site in the main column; the title action moves it to the right sidebar and back; the start-pane entry opens it in the right sidebar. Each surface shows the site at full height.
7. Open a document, then move the site to the right sidebar with Doca next to the conversation title: the document stays open. In the sidebar, open another document, then return to the main column both ways — first with 在中间打开 (Open in the main view) in the sidebar tab's header, then with Doca next to the conversation title. Both times the main column shows the document the sidebar was showing. The same holds for the session activity view (the icon-only **Activity** control in the sidebar tab's header; 活动记录 in the Chinese interface).
7a. Click **Reload the page** (刷新页面) in the sidebar tab's header and again in the main column's header: the embedded page reloads in place, stays on that document and keeps the narrow layout; the site view is not rebuilt.
8. Inside the site, a link that opens a new window stays in the embedded site when it is one of the site's own pages (a document, the ticket list). An attachment of the site opens in a dock Browser tab that is signed in, and so does a link to another site. From the main-column view, a link to another site leaves for the system browser and the site view stays open.
9. Quit DSH with a saved identity and start it again, then open a Doca entry: the site is signed in by itself, with no identity surface shown in between.
10. Sign out inside the site: the identity surface appears within a second and the site stays signed out. The current row offers **Connect** and carries no hint. Click **Connect**: the site is signed in again on its document list, and the surface closes.
11. Switch to a site that is not running: within a second the view shows a failure notice with **Retry** and **Choose another identity**, instead of loading forever. The second action opens the identity surface, where that site's row is marked current and the working site can be selected again.

## Identities

12. With two saved sites, **Select** on the other row switches the connection and the site; the current marker moves to that row. The server log of the new site shows the silent sign-in succeed on its first attempt.
13. Expand **Credentials** in a narrow sidebar. Click either value to reveal it, again to copy the full value and once more to hide it. Only the last eight characters of the key appear. Both values are hidden after closing and reopening the controls.
14. **✕** asks for a second click (**Confirm delete**) and then removes the row; its stored credentials are gone from the credential store. The row of the current connection has no delete control.
15. Tab reaches Credentials, the expanded controls, Select, delete and ＋. Enter activates each one.
16. A password the site refuses: in `.credentials.yaml`, put a wrong value under the reference named as the current identity's `passwordRef` (inside `DOCA_IDENTITIES`), and start DSH. The surface appears within a second with "The site did not accept the saved login" under the rows and **Connect** on the current row. The server log shows exactly one login attempt — still one after a hand-off to the other surface and back — and **Connect** adds exactly one. **＋** opens the form with the stored username and password; correcting the password signs the site in and saves it.
17. No stored password (an identity whose `passwordRef` in `DOCA_IDENTITIES` is empty): the surface says so under the rows and offers no **Connect**. **＋** opens the form with the address filled in; signing in saves the password and shows the site.
18. A connection that is not active (the plugin's row in the profile's `cordis.patch.yml` names a `tokenRef` that has no value in the credential store): the surface says "The current site is not connected" with the reason, and **Connect again** opens the form with the address filled in. Signing in connects the site again.

## Interface

19. Dark theme and English interface: all copy is readable and nothing is left in Chinese; note any Chinese text as a failure. In the dark theme the main-column identity surface is dark as well, its brand column like its credentials card. In English every row shows the full username and site address, with the pills and the actions on the line under them.

## Model tools

20. With the plugin connected, the tool list contains `mcp__doca__doca_tools` and the other meta-tools (not the assistant tools themselves).
21. Ask the model to search Doca: it calls a Doca tool and reports the result. Open a document it read: the reading tab shows it, with headings and lists rendered as such.
22. Ask the model to delete a test file: a confirmation card appears, Esc refuses and the file remains; allowing it removes the file. The session activity lists the operation with its outcome.
23. `doca_put_files` with a path outside the session workspace (`~/…`, `/etc/hosts`, `../…`) is refused and nothing is uploaded. A workspace file is uploaded, and the card names the files.
24. `doca_get_file` shows a confirmation card, then saves a text file into the session workspace. Saving to a path that already exists is refused and the existing file is untouched.
25. A binary file is reported with its Doca file id and not written.

## Shutdown

26. Disable or uninstall the plugin: the entries, the tools and the skill disappear, and no embedded site survives.

## Not covered here

Real-time collaboration inside the embedded site; company-service profiles (a configured user ID); sites that sign in through an external provider; the deployed site before it runs a Doca release with the narrow layout; attachments that download rather than display (DSH cancels downloads); a reading tab's link to the full document while the site is signed out (it needs model activity to open a reading tab, and is covered by the component tests); copy and cut in an embedded spreadsheet (it depends on the site's Doca version: available from 0.3.6, a warning on older sites; covered by the web app's own tests).
