# IceBoxBrowser Scramjet Integration — SUPER CHECK

Date: 2026-12-10  
Branch: `main`

## Result

**PARTIAL — Wisp transport foundation posted; Scramjet browser engine and malware protection are not complete.**

This commit adds a pinned Wisp WebSocket transport dependency and a guarded `/wisp/` endpoint. It does not yet provide a working Scramjet browser client, navigation UI, or malware/phishing blocklist. The project must not be described as fully integrated until those parts are implemented and tested.

## Changes posted

- `package.json`: adds `@mercuryworkshop/wisp-js@0.5.4`.
- `server.mjs`: adds Wisp transport endpoint at `/wisp/`, a transport status endpoint, and transport status in `/healthz`.
- `render.yaml`: sets `buildCommand: npm install` so Render installs the new dependency.
- `README.md`: documents setup, security boundaries, and the incomplete integration status.
- `public/index.html`: intentionally unchanged; the original UI and existing features are preserved.

## Security controls added

- Wisp transport remains disabled unless `SCRAMJET_ENABLED=true`.
- WebSocket upgrades are accepted only at `/wisp/`.
- A same-origin `Origin` header is required.
- Wisp private-network and loopback access options are set to `false`.
- Concurrent proxy sockets are capped by `MAX_PROXY_SOCKETS` (default 80).
- The static file path normalization and traversal guard remain in place.

These are defense-in-depth controls, not a complete security audit. Same-origin checks are not a substitute for authentication or rate limiting at the deployment edge.

## SUPER CHECK

| Check | Result | Evidence / notes |
|---|---|---|
| Original app HTML preserved | PASS | `public/index.html` was not edited in this change set. |
| Wisp dependency pinned | PASS | `@mercuryworkshop/wisp-js@0.5.4` added to package manifest. |
| Wisp endpoint gated | PASS | Requires `SCRAMJET_ENABLED=true`; disabled by default. |
| Private and loopback destinations disabled | PASS | Both Wisp options explicitly set to `false`. |
| Same-origin WebSocket check | PASS | Upgrade handler checks the request Origin host against the Host header. |
| Concurrent connection cap | PASS | Default cap is 80, configurable by environment variable. |
| Render dependency installation configured | PASS | Render build command now runs `npm install`. |
| Repeatable GitHub Actions smoke-check workflow added | PASS | `.github/workflows/super-check.yml` installs dependencies, runs `node --check`, and tests health/status/homepage endpoints. |
| Scramjet client engine bundled | FAIL / NOT IMPLEMENTED | No client controller, Scramjet runtime bundle, or Scramjet service worker has been added yet. |
| IceBoxBrowser navigation UI wired to Scramjet | FAIL / NOT IMPLEMENTED | Existing HTML is preserved and has not yet been wired to the proxy engine. |
| Malware/phishing blocklist integrated | FAIL / NOT IMPLEMENTED | No live threat feed, navigation checks, subresource checks, or allowlist UI has been added. |
| Node syntax check against the posted server file | NOT TESTED | The check is configured in GitHub Actions but no run result is available yet. |
| `npm install` / dependency resolution | NOT TESTED | Must be run by the deployment/build environment. |
| Wisp WebSocket handshake | NOT TESTED | Requires a running service with `SCRAMJET_ENABLED=true`. |
| Render deployment / `/healthz` live check | NOT TESTED | No live Render deployment URL was supplied or tested. |
| Browser playtest / real navigation | NOT TESTED | No browser runtime test was performed. |
| Malware-blocking test cases | NOT TESTED | Protection is not implemented yet. |
| GitHub Actions smoke-check run | NOT TESTED | No run was returned for the workflow commit at the time this report was refreshed. |

## Required next steps

1. Build and serve matching Scramjet 2.x runtime, controller, and service-worker assets; keep all package versions compatible.
2. Add the browser-side controller and connect its transport to the same-origin `/wisp/` endpoint.
3. Integrate a maintained malware/phishing feed, update handling, false-positive allowlist, and checks for top-level navigation and proxied subresources.
4. Add UI controls without replacing the existing IceBoxBrowser layout.
5. Run `npm install`, Node syntax checks, local HTTP and WebSocket smoke tests, and browser playtests.
6. Deploy to Render, verify `/healthz` and `/api/scramjet/status`, then repeat the browser and security tests.

## Licensing note

Scramjet is published under AGPL-3.0-only. Any bundled or modified Scramjet code must retain required notices and satisfy the license's source-availability obligations. This commit currently adds Wisp only, not Scramjet's AGPL client package.
