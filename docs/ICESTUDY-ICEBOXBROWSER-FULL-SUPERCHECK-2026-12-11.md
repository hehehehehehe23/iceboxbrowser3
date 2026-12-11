# IceStudy + IceBoxBrowser — Full POST + SUPER CHECK
Date: 2026-12-11

## Scope
This check covers the IceStudy application, its server-backed classroom layer, the embedded IceBoxBrowser secret workspace, API authorization, PostgreSQL persistence, WebSocket signaling, and browser-visible role controls.

## Changes posted for this audit
- Added a full-playtest GitHub Actions workflow at `.github/workflows/full-supercheck.yml`.
- Added end-to-end tests at `tests/full-supercheck.mjs`.
- Tightened the live classroom UI so the teacher-access panel is hidden from student sessions before a student opens a room.
- The server remains the authorization boundary; the teacher verification endpoint and create-class endpoint validate the private teacher code.

## Existing evidence
- The previous `IceBoxBrowser SUPER CHECK` workflow completed successfully for commit `c67e24a48cd67ad7a1292f856ab25e9b66aa39e7`.
- Its logs show successful syntax checks and smoke tests for health, Wisp secure defaults, homepage serving, removed IceBox Apps link, teacher-code allow/deny, and teacher UI controls.
- A first run of the new full suite failed at a Playwright selector ambiguity (the phrase “Add card” also matched “Add cards from list”). The selector was corrected; the expanded suite is being rerun on the next workflow-triggering commit.

## Full suite planned coverage
- Server health, static assets, method handling, path traversal, secure Wisp defaults, and no-database behavior.
- Teacher code allow/deny, authorized class creation, student joining, duplicate display names, member-token access, teacher-only announcements, and unauthorized student attempts.
- WebSocket chat delivery and teacher-only screen-offer signaling.
- Chromium browser checks for sign-in, primary navigation, student/teacher role visibility, study-set creation, flashcards, routines, focus timer, theme switching, local classroom controls, live classroom creation/joining, chat, announcements, screen-share start/stop UI with a mocked browser stream, and opening the embedded IceBoxBrowser workspace.

## Known limitations to keep visible
- The IceStudy Admin page explicitly identifies itself as a local prototype. Its `bennett` / `matthew` username-only gate and local ban list are not production authentication or server-enforced moderation.
- IceStudy's older local classroom demo remains browser-local and is not a secure cross-device identity system.
- Actual desktop screen capture cannot be silently started by a website. A teacher must click Share and approve the browser's screen/window/tab picker. The test suite can mock the browser media API but cannot prove real physical screen capture or every school-network WebRTC path.
- A real Render deployment/browser test is pending; this environment could not resolve the Render hostname during the audit. GitHub Actions tests run against a temporary local server and temporary PostgreSQL database, not the production Render instance.

## Result
The final PASS / FAIL / NOT TESTED matrix will be updated after the full GitHub Actions run completes. No production deployment or physical screen-sharing success is claimed here.
