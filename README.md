# IceStudy + IceBoxBrowser server

This repository hosts the existing single-file IceStudy/IceBoxBrowser app and an opt-in Wisp transport endpoint intended for a Scramjet browser integration.

## Run locally

Requirements: Node.js 20 or newer.

```bash
npm install
npm start
```

Open http://localhost:3000. Health check: http://localhost:3000/healthz. Transport status: http://localhost:3000/api/scramjet/status.

## Deploy to Render

1. Connect this repository to Render as a Blueprint (it detects `render.yaml`).
2. Deploy the latest commit.
3. Leave `SCRAMJET_ENABLED` unset until the browser-side Scramjet engine is built and tested.
4. Only enable the transport after reviewing the deployment and adding appropriate access controls.

## Security controls

- Wisp accepts WebSocket upgrades only on `/wisp/`.
- The transport is disabled unless `SCRAMJET_ENABLED=true`.
- Same-origin WebSocket Origin checks are required.
- Private-network and loopback destinations are explicitly disabled.
- Concurrent proxy sockets are capped by `MAX_PROXY_SOCKETS` (default 80).
- The Wisp transport is not itself the Scramjet browser engine and does not provide malware detection.
- This service must not be used to evade school, workplace, or other network access policies.

## Scramjet and licensing

The Scramjet packages are AGPL-3.0-only. Any eventual integration or modification must comply with the applicable AGPL source and notice requirements. This commit adds only the Wisp transport dependency and guarded server endpoint; it does not claim that the Scramjet client engine or malware blocklist is complete.

## Existing app preservation

The original IceStudy/IceBoxBrowser HTML remains at `public/index.html`. No changes are made to that file in this transport setup commit.
